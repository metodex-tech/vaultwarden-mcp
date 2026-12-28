import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [cmd, sub, arg] = process.argv.slice(2);
const data = join(process.env.BITWARDENCLI_APPDATA_DIR, "fixture.json");
const fixture = JSON.parse(readFileSync(data, "utf8"));
if (cmd === "status") console.log(JSON.stringify(fixture.status));
else if (cmd === "sync") console.log("ok");
else if (cmd === "list" && sub === "collections") console.log(JSON.stringify([{id:"33333333-3333-3333-3333-333333333333",organizationId:"22222222-2222-2222-2222-222222222222"}]));
else if (cmd === "list") console.log(JSON.stringify(fixture.items));
else if (cmd === "get" && sub === "item") console.log(JSON.stringify(fixture.items.find(i => i.id === arg)));
else if (cmd === "create" && sub === "item") {
  if (arg !== "--raw" || process.argv.length !== 5) process.exit(2);
  const raw = readFileSync(0,"utf8");
  const item = JSON.parse(Buffer.from(raw,"base64").toString("utf8"));
  item.id = "44444444-4444-4444-4444-444444444444";
  fixture.items.push(item);
  writeFileSync(data, JSON.stringify(fixture));
  console.log(JSON.stringify(item));
  console.error(item.login.password); // must never reach MCP
} else process.exit(2);
