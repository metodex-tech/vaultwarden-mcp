const [command, subcommand, id] = process.argv.slice(2);
if (command === "status") {
  process.stdout.write('{"status":"unlocked","userEmail":"not-exposed"}');
} else if (command === "sync") {
  process.stdout.write("Syncing complete.");
} else if (command === "list" && subcommand === "items") {
  process.stdout.write('[{"id":"test-id","name":"Test item","type":1,"notes":null}]');
} else if (command === "get" && subcommand === "item") {
  process.stdout.write(JSON.stringify({
    id,
    type: 1,
    notes: "hidden-note",
    login: { username: "user", password: "mock-password" },
  }));
} else {
  process.exitCode = 2;
}
