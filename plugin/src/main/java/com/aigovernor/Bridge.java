package com.aigovernor;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.*;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.function.Consumer;

/** Newline-delimited JSON link to the Node "brain". Loopback only, authenticated by a per-launch token. */
final class Bridge {
    private final int port;
    private final String token;
    private final Consumer<JsonObject> onMessage;
    private final Runnable onUp;
    private final Runnable onDown;
    private final BlockingQueue<String> out = new LinkedBlockingQueue<>(5000);
    private volatile boolean running = true;
    private volatile boolean up = false;
    private volatile Socket socket;

    Bridge(int port, String token, Consumer<JsonObject> onMessage, Runnable onUp, Runnable onDown) {
        this.port = port; this.token = token; this.onMessage = onMessage; this.onUp = onUp; this.onDown = onDown;
    }

    void start() {
        Thread t = new Thread(this::loop, "AIGovernor-bridge");
        t.setDaemon(true);
        t.start();
    }

    boolean isUp() { return up; }

    void send(JsonObject o) { if (up) out.offer(o.toString()); }

    void stop() {
        running = false;
        try { if (socket != null) socket.close(); } catch (IOException ignored) { }
    }

    private void loop() {
        while (running) {
            Thread writer = null;
            try (Socket s = new Socket()) {
                s.connect(new InetSocketAddress("127.0.0.1", port), 3000);
                s.setTcpNoDelay(true);
                socket = s;
                out.clear();
                Writer w = new BufferedWriter(new OutputStreamWriter(s.getOutputStream(), StandardCharsets.UTF_8));
                JsonObject hello = new JsonObject();
                hello.addProperty("t", "hello");
                hello.addProperty("token", token);
                w.write(hello + "\n");
                w.flush();
                BufferedReader r = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
                up = true;
                writer = new Thread(() -> {
                    try {
                        while (true) { w.write(out.take()); w.write('\n'); if (out.isEmpty()) w.flush(); }
                    } catch (InterruptedException | IOException ignored) { }
                }, "AIGovernor-bridge-writer");
                writer.setDaemon(true);
                writer.start();
                onUp.run();
                String line;
                while ((line = r.readLine()) != null) {
                    try { onMessage.accept(JsonParser.parseString(line).getAsJsonObject()); }
                    catch (RuntimeException ignored) { /* a malformed line never kills the link */ }
                }
            } catch (IOException ignored) {
                // brain not up yet, retry below
            } finally {
                if (writer != null) writer.interrupt();
                if (up) { up = false; if (running) onDown.run(); }
            }
            try { Thread.sleep(2000); } catch (InterruptedException e) { return; }
        }
    }
}
