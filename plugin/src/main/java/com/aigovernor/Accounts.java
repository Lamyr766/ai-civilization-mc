package com.aigovernor;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import java.io.IOException;
import java.nio.file.*;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Locale;

/** Password accounts for "internet mode": an offline-mode server can't otherwise tell who is who. */
final class Accounts {
    private final Path file;
    private JsonObject data = new JsonObject();

    Accounts(Path file) throws IOException {
        this.file = file;
        if (Files.exists(file)) data = JsonParser.parseString(Files.readString(file)).getAsJsonObject();
    }

    synchronized boolean exists(String name) { return data.has(key(name)); }

    /** The slow hashing happens outside the lock, because the game thread asks exists() whenever someone joins. */
    boolean register(String name, String password) throws Exception {
        if (exists(name)) return false;
        byte[] salt = new byte[16];
        new SecureRandom().nextBytes(salt);
        JsonObject o = new JsonObject();
        o.addProperty("salt", Base64.getEncoder().encodeToString(salt));
        o.addProperty("hash", Base64.getEncoder().encodeToString(hash(password, salt)));
        synchronized (this) {
            if (exists(name)) return false;
            data.add(key(name), o);
            try {
                Path tmp = file.resolveSibling(file.getFileName() + ".tmp");
                Files.writeString(tmp, data.toString());
                Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING);
            } catch (IOException e) { data.remove(key(name)); throw e; } // not saved, so not registered
        }
        return true;
    }

    boolean check(String name, String password) throws GeneralSecurityException {
        JsonObject o;
        synchronized (this) { o = data.getAsJsonObject(key(name)); }
        if (o == null) return false;
        byte[] salt = Base64.getDecoder().decode(o.get("salt").getAsString());
        return MessageDigest.isEqual(hash(password, salt), Base64.getDecoder().decode(o.get("hash").getAsString()));
    }

    private static byte[] hash(String pw, byte[] salt) throws GeneralSecurityException {
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            .generateSecret(new PBEKeySpec(pw.toCharArray(), salt, 210_000, 256)).getEncoded();
    }

    private static String key(String n) { return n.toLowerCase(Locale.ROOT); }
}
