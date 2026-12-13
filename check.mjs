import { spawn } from "child_process";

const server = spawn("node", ["build/index.js"], { stdio: ["pipe", "pipe", "pipe"] });

let buffer = "";
let stderrOutput = "";
let finished = false;

server.stderr.on("data", (chunk) => {
  stderrOutput += chunk.toString();
});

server.on("exit", (code) => {
  if (finished) return;
  finished = true;
  clearTimeout(timeoutId);
  console.error(`MCP Bridge exited before responding (code=${code ?? "null"}).`);
  if (stderrOutput.trim()) {
    console.error(stderrOutput.trim());
  } else {
    console.error("Ensure SSH-MCP Desktop is running before running check.mjs.");
  }
  process.exit(code && code !== 0 ? code : 1);
});

server.stdout.on("data", (data) => {
  buffer += data.toString();
  const lines = buffer.split("\n");
  buffer = lines.pop() || "";

  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id === 1) {
        send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
      } else if (msg.id === 2) {
        finished = true;
        clearTimeout(timeoutId);
        const tools = msg.result?.tools || [];
        console.log(`Total tools: ${tools.length}`);
        if (tools.length === 0) {
          console.log("(MCP access is currently disabled in SSH-MCP Desktop.)");
        } else {
          tools.forEach((t, i) => console.log(`  ${i + 1}. ${t.name}`));
        }
        server.kill();
        process.exit(0);
      }
    } catch {}
  }
});

function send(msg) {
  server.stdin.write(JSON.stringify(msg) + "\n");
}

send({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "ssh-mcp-smoke-check", version: "1.0.0" },
  },
});

const timeoutId = setTimeout(() => {
  if (finished) return;
  finished = true;
  console.error("Timed out waiting for MCP Bridge response.");
  server.kill();
  process.exit(1);
}, 5000);
