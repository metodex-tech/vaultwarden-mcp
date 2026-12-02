// stdio entry point. Kept at this path for SSH forced-command deployments:
//   docker exec -i <container> node /app/src/server.js
import { startStdio } from "./stdio.js";

await startStdio();
