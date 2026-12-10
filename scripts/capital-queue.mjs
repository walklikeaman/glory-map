#!/usr/bin/env node
//
// The capitals' research queues (ingest-city-works.mjs --capital) → one queue for
// research-locations.mjs, each capital's best-known work first, then each one's second.
//
//   node scripts/capital-queue.mjs                 # writes cities/capitals/_all.json
//   node scripts/research-locations.mjs --queue /mnt/project-files/glorymap-research/cities/capitals/_all.json --top 70 --write --max-dollars 5
//
// The research ledger already skips works it has written, so re-running both moves down
// the list.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { roundRobinQueue } from "../app/lib/country-works.mjs";

const argv = process.argv.slice(2);
const DIR = argv.includes("--dir") ? argv[argv.indexOf("--dir") + 1] : "/mnt/project-files/glorymap-research/cities/capitals/";
const OUT = path.join(DIR, "_all.json");

const queues = fs.readdirSync(DIR)
  .filter((name) => /^Q\d+\.json$/.test(name))
  .sort()
  .map((name) => JSON.parse(fs.readFileSync(path.join(DIR, name), "utf8")).works ?? []);
const works = roundRobinQueue(queues);
fs.writeFileSync(OUT, JSON.stringify({ capitals: queues.length, at: new Date().toISOString(), works }, null, 1));
console.log(`${queues.length} capital queues, ${works.length} works: ${OUT}`);
process.exit(0);
