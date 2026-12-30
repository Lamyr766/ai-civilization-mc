package com.aigovernor;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import org.bukkit.*;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.bukkit.plugin.java.JavaPlugin;

import java.nio.file.*;
import java.util.*;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Deliberately thin: this plugin reports what happens and carries out a fixed set of operations (see Ops).
 * All town logic lives in the Node app. The AI never gets a console or operator rights.
 */
public final class AIGovernor extends JavaPlugin {
    Bridge bridge;
    Ops ops;
    Accounts accounts;
    /** Lower-case citizen name -> town id. Only the brain may log these in. */
    final Map<String, String> citizens = new ConcurrentHashMap<>();
    static final String HOME = "home";
    record Town(Location center, Location spawn, int radius) {}
    final Map<String, Town> towns = new ConcurrentHashMap<>();
    volatile boolean war = false;
    /** Lower-case names of players the rival town may fight back against. */
    final Set<String> foes = ConcurrentHashMap.newKeySet();
    /** Citizen name -> login ticket expiry (ms). */
    final Map<String, Long> tickets = new ConcurrentHashMap<>();
    final Set<UUID> loggedIn = ConcurrentHashMap.newKeySet();
    /** Lower-case name -> cell location. */
    final Map<String, Location> jailed = new ConcurrentHashMap<>();
    /** Blocks that belong to town buildings. Main thread only. */
    final Set<Long> structures = new HashSet<>();
    volatile boolean internetMode = false;

    @Override public void onEnable() {
        String port = System.getenv("AICIV_PORT"), token = System.getenv("AICIV_TOKEN");
        try {
            Files.createDirectories(getDataFolder().toPath());
            accounts = new Accounts(getDataFolder().toPath().resolve("accounts.json"));
            Path names = getDataFolder().toPath().resolve("citizens.txt");
            if (Files.exists(names)) for (String n : Files.readAllLines(names)) citizens.put(n, HOME);
            // Remembered so that internet mode still protects the server while the brain is away.
            internetMode = Files.exists(getDataFolder().toPath().resolve("internet-mode"));
        } catch (Exception e) {
            getLogger().severe("Could not read plugin data, shutting down to stay safe: " + e);
            getServer().shutdown();
            return;
        }
        ops = new Ops(this);
        getServer().getPluginManager().registerEvents(new Events(this), this);
        getServer().getScheduler().runTaskTimer(this, ops::tick, 20, 10);
        if (port == null || token == null) {
            getLogger().warning("Not started by the launcher, so the town is asleep. Use LAUNCHER.bat / launcher.sh.");
            return;
        }
        bridge = new Bridge(Integer.parseInt(port), token,
            msg -> getServer().getScheduler().runTask(this, () -> handle(msg)),
            () -> getServer().getScheduler().runTask(this, this::announceReady),
            this::brainLost);
        bridge.start();
        // The launcher may die while the server is still starting, before there is any link to lose.
        getServer().getScheduler().runTaskLater(this, () -> { if (losses == 0 && !bridge.isUp()) { getLogger().warning("The launcher never came. Closing."); getServer().shutdown(); } }, 120 * 20L);
    }

    @Override public void onDisable() { if (bridge != null) bridge.stop(); if (ops != null) ops.cleanup(); }

    /** If the launcher dies, save and close too, so no orphaned server is left holding the port. */
    private void brainLost() {
        getLogger().warning("Lost the launcher. Closing in 45 seconds unless it comes back.");
        int n = ++losses; // a later loss starts its own countdown
        getServer().getScheduler().runTaskLater(this, () -> { if (n == losses && !bridge.isUp()) getServer().shutdown(); }, 45 * 20L);
    }
    private volatile int losses = 0; // only the bridge thread counts

    private void announceReady() {
        World w = getServer().getWorlds().get(0);
        JsonObject o = event("ready");
        o.addProperty("world", w.getUID().toString());
        JsonArray ps = new JsonArray();
        for (Player p : getServer().getOnlinePlayers()) if (!isCitizen(p) && !locked(p)) ps.add(p.getName());
        o.add("players", ps);
        send(o);
    }

    private void handle(JsonObject msg) {
        try {
            ops.start(msg.get("op").getAsString(), msg).whenComplete((data, e) -> reply(msg, data, e instanceof CompletionException && e.getCause() != null ? e.getCause() : e));
        } catch (Exception e) { reply(msg, null, e); }
    }
    private void reply(JsonObject msg, JsonElement data, Throwable e) {
        if (!msg.has("id")) return;
        JsonObject reply = event("reply");
        reply.add("id", msg.get("id"));
        if (e == null) reply.add("data", data); else reply.addProperty("error", String.valueOf(e.getMessage() == null ? e : e.getMessage()));
        send(reply);
    }

    static JsonObject event(String type) { JsonObject o = new JsonObject(); o.addProperty("t", type); return o; }
    void send(JsonObject o) { if (bridge != null) bridge.send(o); }

    boolean isCitizen(Player p) { return citizens.containsKey(p.getName().toLowerCase(Locale.ROOT)); }
    boolean locked(Player p) { return internetMode && !isCitizen(p) && !loggedIn.contains(p.getUniqueId()); }
    String townOf(Player p) { return citizens.getOrDefault(p.getName().toLowerCase(Locale.ROOT), HOME); }
    /** Where this player or citizen belongs when they respawn or are released. */
    Location spawnOf(Player p) { Town t = towns.get(townOf(p)); return t == null ? null : t.spawn; }
    /** Id of the town this place is in, or null. */
    String townAt(Location l) {
        for (var e : towns.entrySet()) {
            Town t = e.getValue();
            if (l.getWorld().equals(t.center.getWorld()) && Math.abs(l.getX() - t.center.getX()) <= t.radius && Math.abs(l.getZ() - t.center.getZ()) <= t.radius) return e.getKey();
        }
        return null;
    }
    static long key(int x, int y, int z) { return ((long) x & 0x3FFFFFF) << 38 | ((long) z & 0x3FFFFFF) << 12 | (y & 0xFFF); }

    @Override public boolean onCommand(CommandSender sender, Command cmd, String label, String[] args) {
        if (!(sender instanceof Player p)) { sender.sendMessage("Use this in game."); return true; }
        String name = cmd.getName();
        if (name.equals("register") || name.equals("login")) { auth(p, name, args); return true; }
        if (locked(p)) return true;
        if (bridge == null || !bridge.isUp()) { p.sendMessage("§7The town is asleep. Start it from the launcher."); return true; }
        JsonObject o = event("cmd");
        o.addProperty("player", p.getName());
        o.addProperty("cmd", name);
        o.addProperty("args", String.join(" ", args));
        send(o);
        return true;
    }

    /** Wrong passwords per address and name, so reconnecting doesn't give more guesses and nobody can lock out an owner elsewhere. */
    private record Tries(int count, long until) {}
    private final Map<String, Tries> badLogins = new HashMap<>();
    private final Set<UUID> checking = new HashSet<>();
    private static final long HOUR = 3600_000;

    /** Ask for a password, and send away whoever never gives one: they'd hold a slot and someone's name. */
    void askPassword(Player p) {
        p.sendMessage(accounts.exists(p.getName()) ? "§eWelcome back. Use /login <password>" : "§ePick a password: /register <password>");
        getServer().getScheduler().runTaskLater(this, () -> { if (p.isConnected() && locked(p)) p.kickPlayer("You didn't log in. Join again when you're ready."); }, 90 * 20L);
    }

    private void auth(Player p, String what, String[] args) {
        if (!internetMode) { p.sendMessage("§7No password needed on this server."); return; }
        if (!locked(p)) { p.sendMessage("§7You're already logged in."); return; }
        if (args.length != 1 || args[0].length() < 6) { p.sendMessage("§eUse /" + what + " <password> (6+ characters, no spaces)"); return; }
        String pw = args[0], who = (p.getAddress() == null ? "" : p.getAddress().getAddress().getHostAddress()) + " " + p.getName().toLowerCase(Locale.ROOT);
        long now = System.currentTimeMillis();
        badLogins.values().removeIf(t -> t.until < now - HOUR);
        Tries before = badLogins.getOrDefault(who, new Tries(0, now));
        if (before.until > now) { p.sendMessage("§cToo many wrong passwords. Try again in " + ((before.until - now) / 1000 + 1) + " seconds."); return; }
        if (!checking.add(p.getUniqueId())) return; // one guess at a time
        getServer().getScheduler().runTaskAsynchronously(this, () -> {
            Boolean ok;
            try { ok = what.equals("register") ? accounts.register(p.getName(), pw) : accounts.check(p.getName(), pw); }
            catch (Exception e) { getLogger().warning("Login error: " + e); ok = null; }
            final Boolean good = ok;
            getServer().getScheduler().runTask(this, () -> {
                checking.remove(p.getUniqueId());
                boolean wrong = good != null && !good && what.equals("login");
                int n = before.count + 1; // counted even if they already left
                if (wrong) badLogins.put(who, new Tries(n, System.currentTimeMillis() + (n < 5 ? 0 : Math.min(900_000L, 60_000L << Math.min(n - 5, 4)))));
                if (!p.isConnected()) return;
                if (good == null) p.sendMessage("§cThat didn't work. Please try again.");
                else if (good) { badLogins.remove(who); loggedIn.add(p.getUniqueId()); p.sendMessage("§aWelcome, " + p.getName() + "."); Events.sendJoin(this, p); }
                else if (!wrong) p.sendMessage("§cThat name is taken. Use /login <password>");
                else if (n >= 5) p.kickPlayer("Too many wrong passwords.");
                else p.sendMessage("§cWrong password.");
            });
        });
    }

    @Override public List<String> onTabComplete(CommandSender s, Command c, String a, String[] args) {
        if (args.length != 1) return List.of();
        List<String> pool = ops.completions.getOrDefault(c.getName(), List.of());
        String start = args[0].toLowerCase(Locale.ROOT);
        return pool.stream().filter(x -> x.toLowerCase(Locale.ROOT).startsWith(start)).toList();
    }
}
