import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

for (const mode of ["separate", "existing-owner"]) test("stdio tool: create, replay, no secret output or read tools (" + mode + ")", async (t) => {
 const dir = await mkdtemp(join(tmpdir(), "mcp-provision-"));
 const appdata = join(dir, "bw"); const state = join(dir, "state");
 await mkdir(appdata); await mkdir(state);
 const userId = "11111111-1111-1111-1111-111111111111";
 const organizationId = "22222222-2222-2222-2222-222222222222";
 const collectionId = "33333333-3333-3333-3333-333333333333";
 const serverUrl = "https://vault.example.test";
 const policy = join(dir,"policy.json"); const session = join(dir,"session");
 await writeFile(policy, JSON.stringify({ userId, organizationId, collectionId, serverUrl,
  services: { sample: { name: "Sample", username: "test", hiddenFields: ["KEY"] } } }));
 await writeFile(session,"synthetic-session");
 const fixture = join(appdata,"fixture.json");
 await writeFile(fixture,JSON.stringify({ status:{status:"unlocked",userId,serverUrl},items:[] }));
 const entry = fileURLToPath(new URL("../src/provision-server.js",import.meta.url));
 const cli = fileURLToPath(new URL("../fixtures/mock-provision-bw.js",import.meta.url));
 const child=spawn(process.execPath,[entry],{env:{...process.env,BW_CLI_PATH:cli,
  VW_PROVISION_POLICY:policy,VW_PROVISION_SESSION_FILE:session,VW_PROVISION_APPDATA_DIR:appdata,
  VW_PROVISION_STATE_DIR:state,
  ...(mode === "existing-owner" ? {VW_PROVISION_IDENTITY_MODE:mode, BITWARDENCLI_APPDATA_DIR:appdata, VW_SESSION_FILE:session} : {})},stdio:["pipe","pipe","pipe"],windowsHide:true});
 t.after(()=>child.kill());
 let stderr="",stdout=""; child.stderr.setEncoding("utf8").on("data",c=>stderr+=c);
 child.stdout.setEncoding("utf8").on("data",c=>stdout+=c);
 const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
 const req=async(id,method,params={})=>{
   child.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method,params})+"\n");
   const line=await lines.next(); assert.equal(line.done,false);
   const response=JSON.parse(line.value); assert.equal(response.id,id);
   return response.result;
 };
 await req(1,"initialize",{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"test",version:"1"}});
 child.stdin.write(JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})+"\n");
 assert.deepEqual((await req(2,"tools/list")).tools.map(x=>x.name),["provision_secret"]);
 const a=await req(3,"tools/call",{name:"provision_secret",arguments:{service:"sample"}});
 assert.equal(JSON.parse(a.content[0].text).status,"created");
 const b=await req(4,"tools/call",{name:"provision_secret",arguments:{service:"sample"}});
 assert.equal(JSON.parse(b.content[0].text).status,"existing");
 child.stdin.end();
 await new Promise(resolve=>child.on("close",resolve));
 const item=JSON.parse(await readFile(fixture,"utf8")).items[0];
 for (const secret of [item.login.password,item.fields[0].value]) {
  assert.ok(!stdout.includes(secret)); assert.ok(!stderr.includes(secret));
 }
});
