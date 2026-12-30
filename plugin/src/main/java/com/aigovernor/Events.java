package com.aigovernor;

import com.google.gson.JsonObject;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.entity.*;
import org.bukkit.event.*;
import org.bukkit.event.block.*;
import org.bukkit.event.entity.*;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.player.*;
import org.bukkit.projectiles.ProjectileSource;

import java.util.*;

/** Turns game events into messages for the brain and enforces identity, jail and town protection. */
@SuppressWarnings("deprecation") // the string-based chat/kick API is simpler and still supported
final class Events implements Listener {
    private final AIGovernor g;
    private final Map<String, Long> throttle = new HashMap<>();
    private static final Set<Material> VALUABLE = EnumSet.of(Material.DIAMOND_ORE, Material.DEEPSLATE_DIAMOND_ORE,
        Material.EMERALD_ORE, Material.DEEPSLATE_EMERALD_ORE, Material.GOLD_ORE, Material.DEEPSLATE_GOLD_ORE, Material.ANCIENT_DEBRIS);

    Events(AIGovernor g) { this.g = g; }

    static void sendJoin(AIGovernor g, Player p) { say(g, "join", p, null); }
    private static void say(AIGovernor g, String type, Player p, String detail) {
        JsonObject o = AIGovernor.event(type);
        o.addProperty("player", p.getName());
        if (detail != null) o.addProperty("detail", detail);
        Location l = p.getLocation();
        o.addProperty("x", l.getBlockX()); o.addProperty("y", l.getBlockY()); o.addProperty("z", l.getBlockZ());
        o.addProperty("town", g.townAt(l));
        g.send(o);
    }
    private boolean once(String key, long ms) {
        long now = System.currentTimeMillis();
        if (now - throttle.getOrDefault(key, 0L) < ms) return false;
        if (throttle.size() > 2000) throttle.clear();
        throttle.put(key, now);
        return true;
    }
    private boolean held(Player p) { return g.locked(p) || g.jailed.containsKey(p.getName().toLowerCase(Locale.ROOT)); }
    private boolean structure(Block b) { return g.structures.contains(AIGovernor.key(b.getX(), b.getY(), b.getZ())); }

    // ---- identity ----
    @EventHandler(priority = EventPriority.LOWEST) public void preLogin(AsyncPlayerPreLoginEvent e) {
        String n = e.getName().toLowerCase(Locale.ROOT);
        if (g.citizens.containsKey(n)) {
            // Bots join from this PC. Anyone else is turned away without using up the ticket.
            Long until = e.getAddress().isLoopbackAddress() ? g.tickets.remove(n) : null;
            if (until == null || until < System.currentTimeMillis())
                e.disallow(AsyncPlayerPreLoginEvent.Result.KICK_OTHER, "That name belongs to a citizen of this town.");
            return;
        }
        // Offline mode would otherwise let a newcomer boot a player off by reusing the name.
        for (Player p : g.getServer().getOnlinePlayers())
            if (p.getName().equalsIgnoreCase(e.getName()))
                e.disallow(AsyncPlayerPreLoginEvent.Result.KICK_OTHER, "That player is already online.");
    }
    @EventHandler public void join(PlayerJoinEvent e) {
        Player p = e.getPlayer();
        if (g.isCitizen(p)) { e.setJoinMessage(null); g.ops.dress(p); if (!p.hasPlayedBefore() && g.spawnOf(p) != null) p.teleport(g.spawnOf(p)); return; }
        if (!p.hasPlayedBefore() && g.spawnOf(p) != null) p.teleport(g.spawnOf(p));
        if (g.locked(p)) { p.leaveVehicle(); g.askPassword(p); }
        else sendJoin(g, p);
    }
    @EventHandler public void quit(PlayerQuitEvent e) {
        Player p = e.getPlayer();
        g.ops.hush(p);
        if (g.isCitizen(p)) { e.setQuitMessage(null); return; }
        if (!g.locked(p)) say(g, "quit", p, null);
        g.loggedIn.remove(p.getUniqueId());
    }

    // ---- players waiting to log in, and prisoners ----
    @EventHandler public void move(PlayerMoveEvent e) {
        if (e.hasChangedBlock() && g.locked(e.getPlayer())) e.setTo(e.getFrom());
    }
    @EventHandler public void interact(PlayerInteractEvent e) { if (held(e.getPlayer())) e.setCancelled(true); }
    @EventHandler public void entity(PlayerInteractEntityEvent e) { if (held(e.getPlayer())) e.setCancelled(true); }
    @EventHandler public void entity(PlayerInteractAtEntityEvent e) { if (held(e.getPlayer())) e.setCancelled(true); } // armour stands
    @EventHandler public void drop(PlayerDropItemEvent e) { if (g.locked(e.getPlayer())) e.setCancelled(true); }
    @EventHandler public void inv(InventoryClickEvent e) { if (e.getWhoClicked() instanceof Player p && g.locked(p)) e.setCancelled(true); }
    @EventHandler public void pickup(EntityPickupItemEvent e) { if (e.getEntity() instanceof Player p && g.locked(p)) e.setCancelled(true); }
    @EventHandler public void teleport(PlayerTeleportEvent e) {
        if (g.jailed.containsKey(e.getPlayer().getName().toLowerCase(Locale.ROOT)) && e.getCause() != PlayerTeleportEvent.TeleportCause.PLUGIN) e.setCancelled(true);
    }
    @EventHandler(priority = EventPriority.LOWEST) public void command(PlayerCommandPreprocessEvent e) {
        if (!g.locked(e.getPlayer())) return;
        String m = e.getMessage().toLowerCase(Locale.ROOT);
        if (!m.startsWith("/login ") && !m.startsWith("/register ")) { e.setCancelled(true); e.getPlayer().sendMessage("§eLog in first."); }
    }
    @EventHandler public void respawn(PlayerRespawnEvent e) {
        Location cell = g.jailed.get(e.getPlayer().getName().toLowerCase(Locale.ROOT));
        if (cell != null) e.setRespawnLocation(cell);
        else if (g.spawnOf(e.getPlayer()) != null && (g.isCitizen(e.getPlayer()) || !e.isBedSpawn())) e.setRespawnLocation(g.spawnOf(e.getPlayer()));
    }

    // ---- what the town notices ----
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true) public void chat(AsyncPlayerChatEvent e) {
        Player p = e.getPlayer();
        if (g.locked(p)) { e.setCancelled(true); return; }
        e.getRecipients().removeIf(g::locked);
        if (!g.isCitizen(p)) { String msg = e.getMessage(); g.getServer().getScheduler().runTask(g, () -> say(g, "chat", p, msg)); }
    }
    @EventHandler public void death(PlayerDeathEvent e) {
        Player p = e.getEntity();
        String how = e.getDeathMessage();
        g.ops.hush(p);
        if (g.isCitizen(p)) { e.setKeepInventory(true); e.getDrops().clear(); e.setDroppedExp(0); }
        Player k = p.getKiller();
        JsonObject o = AIGovernor.event("death");
        o.addProperty("player", p.getName());
        o.addProperty("detail", how == null ? p.getName() + " died" : how);
        Location l = p.getLocation(); // who was near enough to see it?
        o.addProperty("x", l.getBlockX()); o.addProperty("y", l.getBlockY()); o.addProperty("z", l.getBlockZ());
        o.addProperty("town", g.townAt(l));
        if (k != null && k != p) o.addProperty("killer", k.getName());
        g.send(o);
    }
    @EventHandler(ignoreCancelled = true) public void hit(EntityDamageByEntityEvent e) {
        Entity src = e.getDamager();
        if (src instanceof Projectile pr) { ProjectileSource s = pr.getShooter(); if (s instanceof Player pp) src = pp; }
        if (!(src instanceof Player a)) return;
        if (held(a)) { e.setCancelled(true); return; }
        if (e.getEntity() instanceof Player v && v != a) {
            if (g.locked(v)) { e.setCancelled(true); return; }
            if (g.isCitizen(a)) { // citizens only ever fight the other town, and only in wartime
                boolean enemy = g.isCitizen(v) ? !g.townOf(a).equals(g.townOf(v)) : !g.townOf(a).equals(AIGovernor.HOME) && g.foes.contains(v.getName().toLowerCase(Locale.ROOT));
                if (!g.war || !enemy) e.setCancelled(true);
                return;
            }
            if (once("hit" + a.getName(), 8000)) say(g, "attack", a, v.getName());
        }
    }
    @EventHandler public void lockedDamage(EntityDamageEvent e) { if (e.getEntity() instanceof Player p && g.locked(p)) e.setCancelled(true); }
    @EventHandler public void kill(EntityDeathEvent e) {
        Player k = e.getEntity().getKiller();
        if (k == null || e.getEntity() instanceof Player || g.isCitizen(k)) return;
        if (e.getEntity() instanceof Animals && g.townAt(e.getEntity().getLocation()) != null) say(g, "animal", k, e.getEntity().getType().name().toLowerCase(Locale.ROOT));
        else if (e.getEntity() instanceof Monster && once("mob" + k.getName(), 1500)) say(g, "monster", k, e.getEntity().getType().name().toLowerCase(Locale.ROOT));
    }
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true) public void broke(BlockBreakEvent e) {
        Player p = e.getPlayer();
        if (held(p)) { e.setCancelled(true); return; }
        boolean part = structure(e.getBlock());
        if (g.isCitizen(p)) {
            // Citizens may harvest crops but never dismantle their own town.
            if (part && !(e.getBlock().getBlockData() instanceof org.bukkit.block.data.Ageable)) e.setCancelled(true);
            return;
        }
        Material m = e.getBlock().getType();
        if (part && once("vandal" + p.getName(), 4000)) say(g, "vandal", p, m.name().toLowerCase(Locale.ROOT));
        else if (VALUABLE.contains(m)) say(g, "ore", p, m.name().toLowerCase(Locale.ROOT));
    }
    @EventHandler(ignoreCancelled = true) public void placed(BlockPlaceEvent e) {
        if (held(e.getPlayer())) { e.setCancelled(true); return; }
        if (structure(e.getBlock()) && !g.isCitizen(e.getPlayer())) {
            Material was = e.getBlockReplacedState().getType();
            if (was == Material.WATER || was.isSolid()) { e.setCancelled(true); return; } // filling in the fountain, doubling a slab
            // Something of their own in a gap: theirs to take back, until the town rebuilds here.
            if (!(e.getBlock().getBlockData() instanceof org.bukkit.block.data.Ageable)) g.structures.remove(AIGovernor.key(e.getBlock().getX(), e.getBlock().getY(), e.getBlock().getZ()));
        }
        if (e.getBlock().getType() == Material.TNT && !g.isCitizen(e.getPlayer())) say(g, "tnt", e.getPlayer(), null);
    }

    // ---- keep the town standing ----
    @EventHandler public void boom(EntityExplodeEvent e) { e.blockList().removeIf(this::structure); }
    @EventHandler public void boom(BlockExplodeEvent e) { e.blockList().removeIf(this::structure); }
    @EventHandler public void burn(BlockBurnEvent e) {
        if (!structure(e.getBlock())) return;
        e.setCancelled(true);
        // With nothing to eat it would burn on that spot forever.
        if (e.getIgnitingBlock() != null && e.getIgnitingBlock().getType() == Material.FIRE) e.getIgnitingBlock().setType(Material.AIR);
    }
    @EventHandler public void spread(BlockIgniteEvent e) {
        if ((e.getCause() == BlockIgniteEvent.IgniteCause.SPREAD || e.getCause() == BlockIgniteEvent.IgniteCause.LAVA) && g.townAt(e.getBlock().getLocation()) != null) e.setCancelled(true);
    }
    @EventHandler public void push(BlockPistonExtendEvent e) { if (e.getBlocks().stream().anyMatch(this::structure)) e.setCancelled(true); }
    @EventHandler public void pull(BlockPistonRetractEvent e) { if (e.getBlocks().stream().anyMatch(this::structure)) e.setCancelled(true); }
    /** Also keeps water out of a hole, which would otherwise no longer look like one that needs repair. */
    @EventHandler public void flow(BlockFromToEvent e) { if (structure(e.getToBlock())) e.setCancelled(true); }
    @EventHandler public void dry(BlockFadeEvent e) { if (e.getBlock().getType() == Material.FARMLAND && structure(e.getBlock())) e.setCancelled(true); }
    @EventHandler public void scoop(PlayerBucketFillEvent e) { if (structure(e.getBlock())) e.setCancelled(true); }
    @EventHandler public void pour(PlayerBucketEmptyEvent e) { if (structure(e.getBlock())) e.setCancelled(true); }
    @EventHandler public void trample(EntityChangeBlockEvent e) { if (structure(e.getBlock())) e.setCancelled(true); }
    @EventHandler public void trample(PlayerInteractEvent e) {
        if (e.getAction() == Action.PHYSICAL && e.getClickedBlock() != null && e.getClickedBlock().getType() == Material.FARMLAND && structure(e.getClickedBlock())) e.setCancelled(true);
    }
    @EventHandler public void spawn(CreatureSpawnEvent e) {
        if (e.getSpawnReason() == CreatureSpawnEvent.SpawnReason.NATURAL && e.getEntity() instanceof Enemy && g.townAt(e.getLocation()) != null) e.setCancelled(true);
    }
}
