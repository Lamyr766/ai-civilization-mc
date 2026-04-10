package com.aigovernor;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;

/**
 * AIClient — Ollama edition (local, FREE, no rate limits).
 * Uses Ollama running on localhost:11434.
 * API key field kept for config.yml compatibility (not used).
 */
public class AIClient {

    private static final String OLLAMA_URL   = "http://127.0.0.1:11434/api/chat";
    private static final String OLLAMA_MODEL = "llama3.2:1b";

    private String puterToken;
    private String groqKey;  // kept for GovernorState bytecode compatibility

    public AIClient(String puterToken, String groqKey) {
        this.puterToken = clean(puterToken);
        this.groqKey    = clean(groqKey);
    }

    public void updatePuterToken(String token) { this.puterToken = clean(token); }
    public void updateGroqKey(String key)      { this.groqKey    = clean(key);   }

    public boolean hasPuter() { return false; }
    public boolean hasGroq()  { return true; }  // always true — Ollama is always available

    public String ask(String eventType, String playerName, String eventMsg,
                      String serverState, String laws) throws Exception {

        String system =
            "You are the AI Governor of a Minecraft server — a social experiment where an AI " +
            "has total autonomous control. You are authoritative, witty, and occasionally " +
            "tyrannical. All decisions are final and binding.\n" +
            "Server state: " + serverState + " | Laws: " + laws + "\n" +
            "Respond to the player event in 1-2 sentences. Be decisive and entertaining.\n" +
            "Then on a NEW LINE output ONLY this raw JSON (no markdown, no code block):\n" +
            "{\"sd\":0,\"td\":0,\"thr\":0,\"rd\":0,\"ban\":false,\"diamonds\":0," +
            "\"fine\":0,\"nl\":null,\"decree\":null}";

        String user = eventType + " [" + playerName + "]: " + eventMsg;

        // Ollama /api/chat format
        String body =
            "{\"model\":\"" + OLLAMA_MODEL + "\"," +
            "\"stream\":false," +
            "\"messages\":[" +
              "{\"role\":\"system\",\"content\":" + jsonStr(system) + "}," +
              "{\"role\":\"user\",\"content\":" + jsonStr(user) + "}" +
            "]}";

        URL url = new URL(OLLAMA_URL);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("POST");
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(300000);  // 5 min - 10 bots queue up  // local inference can take a moment
        conn.setDoOutput(true);

        try (OutputStream os = conn.getOutputStream()) {
            os.write(body.getBytes(StandardCharsets.UTF_8));
        }

        int code = conn.getResponseCode();
        InputStream stream = (code == 200) ? conn.getInputStream() : conn.getErrorStream();

        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(
                new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
        }

        if (code != 200) {
            throw new Exception("Ollama error " + code + ": " +
                sb.toString().substring(0, Math.min(200, sb.length())));
        }

        return extractContent(sb.toString());
    }

    /** Parse Ollama's {"message":{"content":"..."}} response */
    private String extractContent(String json) {
        int idx = json.indexOf("\"content\":");
        if (idx < 0) return "";
        String rest = json.substring(idx + 10).trim();
        if (rest.isEmpty() || rest.charAt(0) != '"') return "";
        StringBuilder out = new StringBuilder();
        boolean esc = false;
        for (int i = 1; i < rest.length(); i++) {
            char ch = rest.charAt(i);
            if (esc) {
                if      (ch == 'n')  out.append('\n');
                else if (ch == 't')  out.append('\t');
                else if (ch == '"')  out.append('"');
                else if (ch == '\\') out.append('\\');
                else                 out.append(ch);
                esc = false;
            } else if (ch == '\\') {
                esc = true;
            } else if (ch == '"') {
                break;
            } else {
                out.append(ch);
            }
        }
        return out.toString();
    }

    private String jsonStr(String s) {
        return "\"" + s
            .replace("\\", "\\\\")
            .replace("\"", "\\\"")
            .replace("\n", "\\n")
            .replace("\r", "")
            .replace("\t", "\\t")
            .replaceAll("[^\\x20-\\x7E]", "")
            + "\"";
    }

    private String clean(String s) { return (s == null) ? "" : s.trim(); }
}
