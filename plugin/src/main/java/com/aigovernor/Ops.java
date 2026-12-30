package com.aigovernor;

import com.google.gson.*;
import org.bukkit.*;
import org.bukkit.block.Biome;
import org.bukkit.block.Block;
import org.bukkit.block.data.BlockData;
import org.bukkit.entity.*;
import org.bukkit.generator.BiomeProvider;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.PlayerInventory;
import org.bukkit.inventory.meta.LeatherArmorMeta;
import org.bukkit.scoreboard.*;
import org.bukkit.util.BoundingBox;
import org.bukkit.util.Transformation;
import org.bukkit.util.Vector;

import java.nio.file.*;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;

/** Every action the brain can take in the world. There is intentionally no "run any command" operation. */
@SuppressWarnings("deprecation")
final class Ops {
    private final AIGovernor g;
    final Map<String, List<String>> completions = new HashMap<>();
    private record Bubble(TextDisplay text, long end) {}
    private final Map<UUID, Bubble> bubbles = new HashMap<>();
    private final Map<String, Integer> colors = new HashMap<>();
    private final Map<String, Double> scales = new HashMap<>();

    Ops(AIGovernor g) { this.g = g; }

    private World world() { return g.getServer().getWorlds().get(0); }
    private static String s(JsonObject o, String k) { return o.get(k).getAsString(); }
    private static int i(JsonObject o, String k) { return o.get(k).getAsInt(); }
    private Player player(JsonObject o) {
        Player p = g.getServer().getPlayerExact(s(o, "player"));
        if (p == null) throw new IllegalStateException("offline");
        return p;
    }
    private static JsonElement ok() { return new JsonPrimitive(true); }
    /** Text from AI or players: no colour codes, no control characters. */
    private static String plain(String t) { return t.replaceAll("[§\\p{Cntrl}]", " ").trim(); }

    /** Runs an operation once the land it touches is loaded. Generating chunks on the spot would freeze the game for seconds. */
    CompletableFuture<JsonElement> start(String op, JsonObject o) throws Exception {
        World w = world();
        if (op.equals("findTown")) {
            Location spawn = w.getSpawnLocation(); // biomes come from noise, which any thread may read
            return CompletableFuture.supplyAsync(() -> findTown(w, spawn, o), r -> g.getServer().getScheduler().runTaskAsynchronously(g, r));
        }
        List<CompletableFuture<Chunk>> loading = new ArrayList<>();
        for (long c : touched(op, o)) { int x = (int) c, z = (int) (c >> 32); if (!w.isChunkLoaded(x, z)) loading.add(w.getChunkAtAsyncUrgently(x, z)); }
        if (loading.isEmpty()) return CompletableFuture.completedFuture(run(op, o));
        return CompletableFuture.allOf(loading.toArray(new CompletableFuture[0])).thenApply(v -> { try { return run(op, o); } catch (Exception e) { throw new CompletionException(e); } });
    }
    /** The chunks an operation is about to touch. */
    private Set<Long> touched(String op, JsonObject o) {
        Set<Long> cs = new LinkedHashSet<>();
        switch (op) {
            case "prepare": around(cs, i(o, "x"), i(o, "z"), i(o, "r")); break;
            case "path": {
                int x1 = i(o, "x1"), z1 = i(o, "z1"), x2 = i(o, "x2"), z2 = i(o, "z2"), n = Math.max(1, Math.max(Math.abs(x2 - x1), Math.abs(z2 - z1)));
                for (int s = 0; s <= n; s++) around(cs, x1 + Math.round((x2 - x1) * (float) s / n), z1 + Math.round((z2 - z1) * (float) s / n), 1);
                break;
            }
            case "place": case "missing": case "grow": o.getAsJsonArray("blocks").forEach(e -> around(cs, e.getAsJsonArray().get(0).getAsInt(), e.getAsJsonArray().get(2).getAsInt(), 0)); break;
            case "grave": case "walkTo": case "tp": if (o.has("x")) around(cs, i(o, "x"), i(o, "z"), 1); break;
            case "event": {
                AIGovernor.Town t = g.towns.get(o.has("town") ? s(o, "town") : AIGovernor.HOME);
                if (t != null && s(o, "kind").equals("raid")) around(cs, t.center().getBlockX(), t.center().getBlockZ(), 35);
                break;
            }
            default:
        }
        return cs;
    }
    private static void around(Set<Long> cs, int x, int z, int r) {
        for (int cx = (x - r) >> 4; cx <= (x + r) >> 4; cx++) for (int cz = (z - r) >> 4; cz <= (z + r) >> 4; cz++) cs.add(Chunk.getChunkKey(cx, cz));
    }

    /** Teleports someone even while they carry a speech bubble: the server refuses to move anyone with a passenger. */
    private boolean move(Player p, Location to) {
        p.leaveVehicle(); p.eject();
        boolean ok = p.teleport(to);
        Bubble b = bubbles.get(p.getUniqueId());
        if (b != null && b.text.isValid()) { b.text.teleport(p.getEyeLocation()); p.addPassenger(b.text); }
        return ok;
    }

    JsonElement run(String op, JsonObject o) throws Exception {
        World w = world();
        switch (op) {
            case "setup": {
                colors.clear(); scales.clear();
                Set<String> now = new HashSet<>();
                for (JsonElement e : o.getAsJsonArray("citizens")) {
                    JsonObject c = e.getAsJsonObject();
                    String key = s(c, "name").toLowerCase(Locale.ROOT);
                    now.add(key);
                    // Someone else already here under a newborn's name must not be taken for that citizen.
                    Player taken = g.citizens.containsKey(key) ? null : g.getServer().getPlayerExact(key);
                    if (taken != null) taken.kickPlayer("That name now belongs to a citizen of this town.");
                    g.citizens.put(key, s(c, "town"));
                    scales.put(key, c.get("scale").getAsDouble());
                    colors.put(s(c, "name").toLowerCase(Locale.ROOT), Integer.parseInt(s(c, "color").substring(1), 16));
                }
                g.citizens.keySet().retainAll(now);
                g.getServer().getOnlinePlayers().forEach(this::dress);
                Path dir = g.getDataFolder().toPath();
                Files.write(dir.resolve("citizens.txt"), now);
                boolean was = g.internetMode;
                g.internetMode = o.get("internetMode").getAsBoolean();
                if (!was) g.getServer().getOnlinePlayers().stream().filter(g::locked).forEach(g::askPassword);
                if (g.internetMode) Files.writeString(dir.resolve("internet-mode"), "on"); else Files.deleteIfExists(dir.resolve("internet-mode"));
                completions.clear();
                for (var e : o.getAsJsonObject("completions").entrySet()) {
                    List<String> l = new ArrayList<>();
                    e.getValue().getAsJsonArray().forEach(x -> l.add(x.getAsString()));
                    completions.put(e.getKey(), l);
                }
                w.setGameRule(GameRule.PLAYERS_SLEEPING_PERCENTAGE, 1); // citizens don't use beds, one human can skip the night
                w.setGameRule(GameRule.ANNOUNCE_ADVANCEMENTS, false);
                return ok();
            }
            case "expect": g.tickets.put(s(o, "player").toLowerCase(Locale.ROOT), System.currentTimeMillis() + 30000); return ok();
            case "town": {
                Location c = new Location(w, i(o, "x") + .5, i(o, "y") + 1, i(o, "z") + .5);
                Location spawn = c.clone().add(4, 0, 5); // beside the fountain; the exact centre is solid stone
                g.towns.put(s(o, "town"), new AIGovernor.Town(c, spawn, i(o, "radius")));
                if (s(o, "town").equals(AIGovernor.HOME)) w.setSpawnLocation(spawn);
                return ok();
            }
            case "forgetTown": g.towns.remove(s(o, "town")); return ok();
            case "war": {
                g.war = o.get("on").getAsBoolean();
                g.foes.clear(); o.getAsJsonArray("foes").forEach(e -> g.foes.add(e.getAsString().toLowerCase(Locale.ROOT)));
                return ok();
            }
            case "walkTo": { // put a traveller on the surface when the trail is impassable
                Player p = player(o);
                int x = i(o, "x"), z = i(o, "z");
                return new JsonPrimitive(move(p, new Location(w, x + .5, ground(w, x, z) + 1, z + .5)));
            }
            case "grave": {
                int x = i(o, "x"), y = i(o, "y"), z = i(o, "z");
                w.getBlockAt(x, y, z).setType(Material.POLISHED_ANDESITE, false);
                Block b = w.getBlockAt(x, y, z + 1);
                b.setBlockData(Bukkit.createBlockData("minecraft:oak_wall_sign[facing=south]"), false);
                if (b.getState() instanceof org.bukkit.block.Sign sg) {
                    JsonArray l = o.getAsJsonArray("lines");
                    for (int n = 0; n < Math.min(4, l.size()); n++) sg.getSide(org.bukkit.block.sign.Side.FRONT).setLine(n, plain(l.get(n).getAsString()));
                    sg.setWaxed(true); sg.update(true, false);
                }
                w.getBlockAt(x, y + 1, z).setType(Material.POPPY, false);
                for (int[] d : new int[][]{{0, 0}, {0, 1}}) g.structures.add(AIGovernor.key(x, y, z + d[1]));
                return ok();
            }
            case "prepare": return prepare(w, i(o, "x"), i(o, "z"), i(o, "r"));
            case "place": return place(w, o);
            case "structures": {
                if (o.has("reset")) g.structures.clear();
                for (JsonElement e : o.getAsJsonArray("blocks")) { JsonArray a = e.getAsJsonArray(); g.structures.add(AIGovernor.key(a.get(0).getAsInt(), a.get(1).getAsInt(), a.get(2).getAsInt())); }
                return ok();
            }
            case "missing": { // indexes of blueprint blocks that are now air
                JsonArray out = new JsonArray(), in = o.getAsJsonArray("blocks");
                for (int n = 0; n < in.size(); n++) {
                    JsonArray a = in.get(n).getAsJsonArray();
                    if (w.getBlockAt(a.get(0).getAsInt(), a.get(1).getAsInt(), a.get(2).getAsInt()).getType().isAir()) out.add(n);
                }
                return out;
            }
            case "path": return path(w, i(o, "x1"), i(o, "z1"), i(o, "x2"), i(o, "z2"));
            case "grow": { // tending: nudge some crops along
                int grown = 0;
                for (JsonElement e : o.getAsJsonArray("blocks")) {
                    JsonArray a = e.getAsJsonArray();
                    Block b = w.getBlockAt(a.get(0).getAsInt(), a.get(1).getAsInt(), a.get(2).getAsInt());
                    if (b.getBlockData() instanceof org.bukkit.block.data.Ageable c && b.getType() == Material.WHEAT) {
                        if (c.getAge() < c.getMaximumAge() && Math.random() < .35) { c.setAge(Math.min(c.getMaximumAge(), c.getAge() + 2)); b.setBlockData(c); w.spawnParticle(Particle.HAPPY_VILLAGER, b.getLocation().add(.5, .5, .5), 3, .3, .3, .3); grown++; }
                    } else if (b.getType().isAir() && b.getRelative(0, -1, 0).getType() == Material.FARMLAND) b.setType(Material.WHEAT);
                }
                return new JsonPrimitive(grown);
            }
            case "say": { // a citizen or official speaks
                String name = plain(s(o, "name")), title = o.has("title") ? plain(s(o, "title")) : "", text = plain(s(o, "text"));
                String c = o.has("color") ? s(o, "color") : "§f";
                Player sp = g.getServer().getPlayerExact(name);
                int near = o.has("near") ? i(o, "near") : 0; // the other town's chatter only carries so far
                g.getServer().getOnlinePlayers().forEach(p -> { if (!g.isCitizen(p) && !g.locked(p) && (near == 0 || (sp != null && p.getWorld().equals(sp.getWorld()) && p.getLocation().distance(sp.getLocation()) < near))) p.sendMessage((title.isEmpty() ? "" : "§8[" + c + title + "§8] ") + "§f" + name + "§7: " + text); });
                if (sp != null && g.isCitizen(sp)) bubble(sp, text);
                return ok();
            }
            case "announce": { String t = "§6✦ §e" + plain(s(o, "text")); g.getServer().getOnlinePlayers().forEach(p -> { if (!g.isCitizen(p) && !g.locked(p)) p.sendMessage(t); }); return ok(); }
            case "tell": player(o).sendMessage(s(o, "text").replaceAll("[\\p{Cntrl}&&[^\n]]", "")); return ok();
            case "title": {
                String a = plain(s(o, "title")), b = plain(s(o, "sub"));
                for (Player p : g.getServer().getOnlinePlayers()) if (!o.has("player") || p.getName().equalsIgnoreCase(s(o, "player"))) p.sendTitle("§6" + a, "§f" + b, 10, 70, 20);
                return ok();
            }
            case "tp": {
                Player p = player(o);
                Player target = o.has("to") ? g.getServer().getPlayerExact(s(o, "to")) : null;
                if (o.has("to") && target == null) throw new IllegalStateException("target offline");
                move(p, target != null ? target.getLocation() : new Location(w, i(o, "x") + .5, i(o, "y"), i(o, "z") + .5));
                if (target == null) free(w, p.getBoundingBox()); // the spot may be inside a hillside
                return ok();
            }
            case "jail": {
                Location cell = new Location(w, i(o, "x") + .5, i(o, "y"), i(o, "z") + .5);
                g.jailed.put(s(o, "player").toLowerCase(Locale.ROOT), cell); // leaving just before the verdict doesn't help
                move(player(o), cell);
                return ok();
            }
            case "unjail": {
                g.jailed.remove(s(o, "player").toLowerCase(Locale.ROOT));
                Player p = g.getServer().getPlayerExact(s(o, "player"));
                if (p != null && g.spawnOf(p) != null) move(p, g.spawnOf(p));
                return ok();
            }
            case "give": {
                Player p = player(o);
                ItemStack it = new ItemStack(material(s(o, "item")), i(o, "count"));
                p.getInventory().addItem(it).values().forEach(left -> p.getWorld().dropItem(p.getLocation(), left));
                return ok();
            }
            case "kit": { // make sure a citizen has its tools
                PlayerInventory inv = player(o).getInventory();
                for (JsonElement e : o.getAsJsonArray("items")) { Material m = material(e.getAsString()); if (!inv.contains(m)) inv.addItem(new ItemStack(m)); }
                return ok();
            }
            case "take": { // all or nothing
                PlayerInventory inv = player(o).getInventory();
                Material m = material(s(o, "item")); int n = i(o, "count");
                int have = 0;
                for (ItemStack it : inv.getStorageContents()) if (it != null && it.getType() == m) have += it.getAmount();
                // By kind, not by removeItem(): that skips renamed items, which could then be handed in again and again.
                if (have >= n) for (int k = 0, left = n; k < inv.getStorageContents().length && left > 0; k++) {
                    ItemStack it = inv.getItem(k);
                    if (it == null || it.getType() != m) continue;
                    int cut = Math.min(left, it.getAmount()); left -= cut;
                    it.setAmount(it.getAmount() - cut); inv.setItem(k, it.getAmount() > 0 ? it : null);
                }
                JsonObject r = new JsonObject(); r.addProperty("ok", have >= n); r.addProperty("have", have);
                return r;
            }
            case "drain": { // hand over every listed material
                Player p = player(o); PlayerInventory inv = p.getInventory();
                Set<String> want = new HashSet<>(); o.getAsJsonArray("items").forEach(e -> want.add(e.getAsString()));
                JsonObject r = new JsonObject();
                boolean hand = o.has("hand");
                ItemStack[] slots = hand ? new ItemStack[]{inv.getItemInMainHand()} : inv.getStorageContents();
                for (int n = 0; n < slots.length; n++) {
                    ItemStack it = slots[n];
                    if (it == null || !want.contains(it.getType().getKey().getKey())) continue;
                    String k = it.getType().getKey().getKey();
                    r.addProperty(k, (r.has(k) ? r.get(k).getAsInt() : 0) + it.getAmount());
                    slots[n] = null;
                }
                if (hand) inv.setItemInMainHand(slots[0]); else inv.setStorageContents(slots);
                return r;
            }
            case "heal": { Player p = player(o); p.setFoodLevel(20); p.setSaturation(8); p.setHealth(p.getMaxHealth()); return ok(); }
            case "map": return map(w, i(o, "x"), i(o, "z"), i(o, "w"), i(o, "h"));
            case "status": {
                JsonObject r = new JsonObject();
                r.addProperty("time", w.getTime()); r.addProperty("full", w.getFullTime()); r.addProperty("storm", w.hasStorm());
                r.addProperty("tps", Math.min(20, g.getServer().getTPS()[0]));
                JsonArray ps = new JsonArray();
                for (Player p : g.getServer().getOnlinePlayers()) {
                    if (g.isCitizen(p) || g.locked(p) || !p.getWorld().equals(w)) continue;
                    JsonObject x = new JsonObject(); x.addProperty("name", p.getName());
                    x.addProperty("x", p.getLocation().getBlockX()); x.addProperty("y", p.getLocation().getBlockY()); x.addProperty("z", p.getLocation().getBlockZ());
                    ps.add(x);
                }
                r.add("players", ps);
                return r;
            }
            case "sidebar": sidebar(player(o), s(o, "title"), o.getAsJsonArray("lines")); return ok();
            case "event": return worldEvent(w, s(o, "kind"), o);
            default: throw new IllegalArgumentException("unknown op " + op);
        }
    }

    private static Material material(String n) { Material m = Material.matchMaterial(n); if (m == null || !m.isItem()) throw new IllegalArgumentException("no such item " + n); return m; }

    // ---- choosing and shaping land ----
    private JsonElement findTown(World w, Location from, JsonObject o) {
        if (o.has("x")) return findNeighbour(w, new Location(w, i(o, "x"), 70, i(o, "z"))); // a second town keeps its distance from the first
        BiomeProvider biomes = w.vanillaBiomeProvider();
        Biome[] flat = {Biome.PLAINS, Biome.SUNFLOWER_PLAINS, Biome.MEADOW, Biome.SAVANNA};
        Location best = from; double bestScore = -1;
        for (int[] d : new int[][]{{0, 0}, {500, 0}, {-500, 0}, {0, 500}, {0, -500}}) {
            var hit = w.locateNearestBiome(from.clone().add(d[0], 0, d[1]), 1200, 32, 64, flat);
            if (hit == null) continue;
            Location l = hit.getLocation();
            // Biome lookups come from noise, so scoring candidates doesn't generate any chunks.
            for (int ox = -96; ox <= 96; ox += 48) for (int oz = -96; oz <= 96; oz += 48) {
                int open = 0, trees = 0, bad = 0;
                for (int x = -112; x <= 112; x += 16) for (int z = -112; z <= 112; z += 16) {
                    String b = biomes.getBiome(w, l.getBlockX() + ox + x, 70, l.getBlockZ() + oz + z).getKey().getKey();
                    boolean near = Math.abs(x) <= 56 && Math.abs(z) <= 56;
                    if (b.contains("river") || b.contains("ocean") || b.contains("swamp") || b.contains("peak") || b.contains("windswept")) bad += near ? 3 : 1;
                    else if (near && (b.contains("plains") || b.contains("meadow") || b.contains("savanna"))) open++;
                    else if (!near && (b.contains("forest") || b.contains("taiga"))) trees++;
                }
                double score = open * 2 + Math.min(trees, 40) * 1.5 - bad * 2;
                if (score > bestScore) { bestScore = score; best = new Location(w, l.getBlockX() + ox, 0, l.getBlockZ() + oz); }
            }
        }
        JsonObject r = new JsonObject();
        r.addProperty("x", best.getBlockX()); r.addProperty("z", best.getBlockZ()); r.addProperty("score", bestScore);
        return r;
    }

    private JsonElement findNeighbour(World w, Location from) {
        BiomeProvider biomes = w.vanillaBiomeProvider();
        double best = -1e9; int bx = from.getBlockX() + 240, bz = from.getBlockZ();
        for (int dist = 200; dist <= 380; dist += 45) for (int a = 0; a < 24; a++) {
            int cx = from.getBlockX() + (int) (Math.cos(a * Math.PI / 12) * dist), cz = from.getBlockZ() + (int) (Math.sin(a * Math.PI / 12) * dist);
            double score = -dist / 20.0;
            for (int x = -56; x <= 56; x += 16) for (int z = -56; z <= 56; z += 16) score += land(biomes, w, cx + x, cz + z);
            for (int k = 1; k < 12; k++) score += Math.min(0, land(biomes, w, from.getBlockX() + (cx - from.getBlockX()) * k / 12, from.getBlockZ() + (cz - from.getBlockZ()) * k / 12)) * 2; // a dry road between them
            if (score > best) { best = score; bx = cx; bz = cz; }
        }
        JsonObject r = new JsonObject();
        r.addProperty("x", bx); r.addProperty("z", bz); r.addProperty("score", best);
        return r;
    }
    private static double land(BiomeProvider biomes, World w, int x, int z) {
        String b = biomes.getBiome(w, x, 70, z).getKey().getKey();
        if (b.contains("river") || b.contains("ocean") || b.contains("swamp")) return -4;
        if (b.contains("peak") || b.contains("windswept") || b.contains("slope")) return -3;
        return b.contains("plains") || b.contains("meadow") || b.contains("savanna") ? 1.5 : 1;
    }

    private static int ground(World w, int x, int z) {
        int y = w.getHighestBlockYAt(x, z, HeightMap.MOTION_BLOCKING_NO_LEAVES);
        while (y > w.getMinHeight() + 1) {
            Block b = w.getBlockAt(x, y, z);
            if (Tag.LOGS.isTagged(b.getType()) || Tag.LEAVES.isTagged(b.getType()) || (!b.getType().isSolid() && !b.isLiquid())) y--; else break;
        }
        return y;
    }

    private JsonElement prepare(World w, int cx, int cz, int r) {
        List<Integer> hs = new ArrayList<>();
        for (int x = -r; x <= r; x++) for (int z = -r; z <= r; z++) hs.add(ground(w, cx + x, cz + z));
        Collections.sort(hs);
        int y = hs.get(hs.size() / 2);
        for (int x = -r; x <= r; x++) for (int z = -r; z <= r; z++) {
            for (int h = 24; h >= 1; h--) { Block b = w.getBlockAt(cx + x, y + h, cz + z); if (!b.getType().isAir()) b.setType(Material.AIR, false); }
            w.getBlockAt(cx + x, y, cz + z).setType(Material.GRASS_BLOCK, false);
            for (int d = 1; d <= 16; d++) { Block b = w.getBlockAt(cx + x, y - d, cz + z); if (b.getType().isSolid()) break; b.setType(Material.DIRT, false); }
        }
        free(w, new BoundingBox(cx - r, y - 17, cz - r, cx + r + 1, y + 1, cz + r + 1));
        return new JsonPrimitive(y);
    }

    /** Never wall anyone into the masonry or bury them: whoever is stuck in a block here is lifted to open air. */
    private void free(World w, BoundingBox area) {
        for (Entity en : w.getNearbyEntities(area, e -> e instanceof Player)) {
            Player p = (Player) en;
            if (p.isDead() || p.getGameMode() == GameMode.SPECTATOR || !w.hasCollisionsIn(p.getBoundingBox().expand(-.05))) continue;
            Location up = p.getLocation().toCenterLocation(); // the middle of a block, clear of its neighbours
            up.setY(p.getLocation().getBlockY());
            for (int k = 0; k < 48 && !(up.getBlock().isPassable() && up.getBlock().getRelative(0, 1, 0).isPassable()); k++) up.add(0, 1, 0);
            move(p, up);
        }
    }

    private JsonElement path(World w, int x1, int z1, int x2, int z2) {
        int n = Math.max(Math.abs(x2 - x1), Math.abs(z2 - z1));
        for (int s = 0; s <= n; s++) for (int side = -1; side <= 1; side++) {
            int x = x1 + Math.round((x2 - x1) * (float) s / Math.max(1, n)), z = z1 + Math.round((z2 - z1) * (float) s / Math.max(1, n));
            if (Math.abs(x2 - x1) > Math.abs(z2 - z1)) z += side; else x += side;
            int y = ground(w, x, z);
            Block b = w.getBlockAt(x, y, z);
            if (g.structures.contains(AIGovernor.key(x, y, z))) continue;
            if (b.getType() == Material.GRASS_BLOCK || b.getType() == Material.DIRT) {
                Block up = b.getRelative(0, 1, 0);
                if (!up.getType().isAir() && !up.getType().isSolid()) up.setType(Material.AIR, false);
                if (up.getType().isAir()) b.setType(Material.DIRT_PATH, false);
            } else if (b.getType() == Material.WATER) b.setType(Material.OAK_PLANKS, false);
        }
        return ok();
    }

    private JsonElement place(World w, JsonObject o) {
        Player by = o.has("by") ? g.getServer().getPlayerExact(s(o, "by")) : null;
        BoundingBox area = null;
        for (JsonElement e : o.getAsJsonArray("blocks")) {
            JsonArray a = e.getAsJsonArray();
            int x = a.get(0).getAsInt(), y = a.get(1).getAsInt(), z = a.get(2).getAsInt();
            BlockData d = Bukkit.createBlockData("minecraft:" + a.get(3).getAsString());
            Block b = w.getBlockAt(x, y, z);
            b.setBlockData(d, false);
            g.structures.add(AIGovernor.key(x, y, z));
            if (by != null) {
                Location c = b.getLocation().add(.5, .5, .5);
                w.playSound(c, d.getSoundGroup().getPlaceSound(), .6f, 1f);
                w.spawnParticle(Particle.BLOCK, c, 6, .3, .3, .3, d);
            }
            area = area == null ? BoundingBox.of(b) : area.union(BoundingBox.of(b));
        }
        if (area != null) free(w, area);
        if (by != null) by.swingMainHand();
        return ok();
    }

    // ---- looks ----
    void dress(Player p) {
        Integer c = colors.get(p.getName().toLowerCase(Locale.ROOT));
        if (c == null) return;
        Material[] ms = {Material.LEATHER_BOOTS, Material.LEATHER_LEGGINGS, Material.LEATHER_CHESTPLATE, Material.LEATHER_HELMET};
        ItemStack[] armor = new ItemStack[4];
        for (int n = 0; n < 4; n++) {
            armor[n] = new ItemStack(ms[n]);
            LeatherArmorMeta m = (LeatherArmorMeta) armor[n].getItemMeta();
            m.setColor(Color.fromRGB(c)); m.setUnbreakable(true);
            armor[n].setItemMeta(m);
        }
        p.getInventory().setArmorContents(armor);
        var size = p.getAttribute(org.bukkit.attribute.Attribute.GENERIC_SCALE);
        if (size != null) size.setBaseValue(scales.getOrDefault(p.getName().toLowerCase(Locale.ROOT), 1.0));
    }

    private void bubble(Player p, String text) {
        hush(p);
        TextDisplay t = p.getWorld().spawn(p.getEyeLocation(), TextDisplay.class, d -> {
            d.setText(text); d.setLineWidth(170); d.setBillboard(Display.Billboard.CENTER); d.setPersistent(false);
            d.setBackgroundColor(Color.fromARGB(170, 15, 25, 20));
            Transformation tr = d.getTransformation(); tr.getTranslation().set(0, .55f, 0); tr.getScale().set(.8f); d.setTransformation(tr);
        });
        p.addPassenger(t);
        bubbles.put(p.getUniqueId(), new Bubble(t, System.currentTimeMillis() + 3500 + text.length() * 45L));
    }
    /** Takes the speech bubble away, for example when its citizen dies or leaves. */
    void hush(Player p) { Bubble b = bubbles.remove(p.getUniqueId()); if (b != null) b.text.remove(); }

    void tick() {
        long now = System.currentTimeMillis();
        bubbles.entrySet().removeIf(e -> { if (e.getValue().end > now && e.getValue().text.isValid()) return false; e.getValue().text.remove(); return true; });
        for (Player p : g.getServer().getOnlinePlayers()) {
            Location cell = g.jailed.get(p.getName().toLowerCase(Locale.ROOT));
            if (cell != null && !p.isDead() && (!p.getWorld().equals(cell.getWorld()) || p.getLocation().distanceSquared(cell) > 9)) move(p, cell);
        }
    }
    void cleanup() { bubbles.values().forEach(b -> b.text.remove()); }

    private void sidebar(Player p, String title, JsonArray lines) {
        Scoreboard b = p.getScoreboard();
        if (b.getObjective("aiciv") == null) { b = Bukkit.getScoreboardManager().getNewScoreboard(); p.setScoreboard(b); }
        Objective o = b.getObjective("aiciv");
        if (o == null) { o = b.registerNewObjective("aiciv", Criteria.DUMMY, title); o.setDisplaySlot(DisplaySlot.SIDEBAR); }
        o.setDisplayName(title);
        for (int n = 0; n < 12; n++) {
            String entry = "§" + Integer.toHexString(n) + "§r";
            if (n >= lines.size()) { b.resetScores(entry); continue; }
            Team t = b.getTeam("l" + n);
            if (t == null) { t = b.registerNewTeam("l" + n); t.addEntry(entry); }
            t.setPrefix(lines.get(n).getAsString());
            o.getScore(entry).setScore(lines.size() - n);
        }
    }

    // ---- live map for the dashboard: one RGB triple per block, base64 ----
    private JsonElement map(World w, int x0, int z0, int ww, int hh) {
        byte[] out = new byte[ww * hh * 3];
        for (int x = 0; x < ww; x++) {
            int prev = Integer.MIN_VALUE;
            for (int z = 0; z < hh; z++) {
                int bx = x0 + x, bz = z0 + z;
                if (!w.isChunkLoaded(bx >> 4, bz >> 4)) { prev = Integer.MIN_VALUE; continue; }
                int y = w.getHighestBlockYAt(bx, bz, HeightMap.WORLD_SURFACE);
                Color c = w.getBlockAt(bx, y, bz).getBlockData().getMapColor();
                double k = prev == Integer.MIN_VALUE || y == prev ? .88 : y > prev ? 1 : .74;
                prev = y;
                int at = (z * ww + x) * 3;
                out[at] = (byte) (c.getRed() * k); out[at + 1] = (byte) (c.getGreen() * k); out[at + 2] = (byte) (c.getBlue() * k);
            }
        }
        return new JsonPrimitive(Base64.getEncoder().encodeToString(out));
    }

    private JsonElement worldEvent(World w, String kind, JsonObject o) {
        AIGovernor.Town town = g.towns.get(o.has("town") ? s(o, "town") : AIGovernor.HOME);
        if (town == null) throw new IllegalStateException("no town yet");
        Location at = town.center();
        Random r = new Random();
        switch (kind) {
            case "raid":
                for (int n = 0; n < 8; n++) {
                    double a = r.nextDouble() * Math.PI * 2; int x = at.getBlockX() + (int) (Math.cos(a) * 34), z = at.getBlockZ() + (int) (Math.sin(a) * 34);
                    Zombie m = w.spawn(new Location(w, x + .5, ground(w, x, z) + 1, z + .5), Zombie.class);
                    m.setShouldBurnInDay(false); m.setPersistent(false); m.setCustomName("§cRaider"); m.setCanPickupItems(false);
                }
                w.playSound(at, Sound.EVENT_RAID_HORN, 60f, 1f);
                return ok();
            case "horn": w.playSound(at, Sound.EVENT_RAID_HORN, 60f, 1f); return ok();
            case "storm": w.setStorm(true); w.setThundering(true); w.setWeatherDuration(3600); w.setThunderDuration(3600); return ok();
            case "clear": w.setStorm(false); w.setThundering(false); return ok();
            case "festival":
                for (int n = 0; n < 10; n++) {
                    Location l = at.clone().add(new Vector(r.nextInt(21) - 10, 2, r.nextInt(21) - 10));
                    g.getServer().getScheduler().runTaskLater(g, () -> w.spawn(l, Firework.class, f -> {
                        var m = f.getFireworkMeta(); m.setPower(1);
                        m.addEffect(FireworkEffect.builder().withColor(Color.fromRGB(r.nextInt(0xFFFFFF)), Color.ORANGE).withFade(Color.WHITE).with(FireworkEffect.Type.values()[r.nextInt(5)]).trail(true).build());
                        f.setFireworkMeta(m);
                    }), n * 14L);
                }
                return ok();
            default: throw new IllegalArgumentException("unknown event");
        }
    }
}
