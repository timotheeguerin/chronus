import { randomBytes } from "crypto";
import { once } from "events";
import { readFileSync } from "fs";
import { mkdir, readFile, writeFile } from "fs/promises";
import type { Server } from "http";
import { dirname, join } from "path";

import { runServer } from "verdaccio";
import { parse, stringify } from "yaml";

import * as locations from "./locations.js";

const REGISTRY_MOCK_PORT = locations.REGISTRY_MOCK_PORT;

export async function start() {
  const server: Server = await runServer(locations.configPath());
  server.listen(Number(REGISTRY_MOCK_PORT), "localhost");
  await once(server, "listening");
  return server;
}

export const getIntegrity = (pkgName: string, pkgVersion: string): string => {
  return JSON.parse(readFileSync(join(locations.storage(), pkgName, "package.json"), "utf8")).versions[pkgVersion].dist
    .integrity;
};

export { REGISTRY_MOCK_PORT };

async function tempdir(): Promise<string> {
  const uid = randomBytes(8).toString("hex");
  const path = join(process.cwd(), `.temp/tests/${uid}`);
  await mkdir(path, { recursive: true });
  return path;
}

export async function prepare() {
  const storage = await tempdir();
  const content = await readFile(join(locations.registry(), "config.yaml"));
  const config: any = parse(content.toString());
  await mkdir(dirname(locations.configPath()), { recursive: true });
  await writeFile(
    locations.configPath(),
    stringify({
      ...config,
      storage,
      auth: {
        ...config.auth,
        htpasswd: { ...config.auth.htpasswd, file: join(storage, "htpasswd") },
      },
      uplinks: {
        npmjs: {
          url: process.env["PNPM_REGISTRY_MOCK_UPLINK"] || "https://registry.npmjs.org/",
          // performance improvements
          // https://verdaccio.org/docs/en/uplinks

          // avoid go to uplink is offline
          max_fails: 100,
          // default is 10 min, avoid hit the registry for metadata
          maxage: "30m",
          // increase threshold to avoid uplink is offline
          fail_timeout: "10m",
          // increase threshold to avoid uplink is offline
          timeout: "600s",
          // pass down to request.js
          agent_options: {
            keepAlive: true,
            maxSockets: 40,
            maxFreeSockets: 10,
          },
        },
      },
    }),
  );
}
