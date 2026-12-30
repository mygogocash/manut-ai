// Read-only file loader for tools/shop-tests/jobs/.
// Refuses symlinks, oversized files, unknown versions, duplicate job IDs, and mismatched filenames.

import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { MAX_JOB_BYTES, parseJobJson, validateAnswersFixture } from "./schema.mjs";

/** Named upper bound on job files loaded in one pass. */
export const MAX_JOB_FILES = 500;

function readSafeFile(filePath) {
  const stat = lstatSync(filePath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`refusing non-regular or symlink file: ${filePath}`);
  }
  if (stat.size > MAX_JOB_BYTES) {
    throw new Error(`refusing file over ${MAX_JOB_BYTES} bytes: ${filePath}`);
  }
  return readFileSync(filePath, "utf8");
}

/** Loads and validates one job JSON file, refusing unknown versions or mismatched filenames. */
export function loadJobFile(filePath) {
  const text = readSafeFile(filePath);
  const result = parseJobJson(text);
  if (!result.ok) {
    throw new Error(`Invalid job file ${basename(filePath)}: ${result.errors.join("; ")}`);
  }
  const expectedFile = `${result.job.id}.json`;
  if (basename(filePath) !== expectedFile) {
    throw new Error(`Filename mismatch: ${basename(filePath)} must be ${expectedFile}`);
  }
  return result.job;
}

/** Loads and validates the companion `.answers.json` fixture beside a job. */
export function loadAnswersFile(filePath, job) {
  const text = readSafeFile(filePath);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`Invalid JSON in ${basename(filePath)}: ${err.message}`);
  }
  const result = validateAnswersFixture(parsed, job);
  if (!result.ok) {
    throw new Error(`Invalid answers file ${basename(filePath)}: ${result.errors.join("; ")}`);
  }
  return result.answers;
}

/** Loads every job and its companion answer fixture from `jobsDir`, sorted by filename. */
export function loadAllJobs(jobsDir) {
  const dirStat = lstatSync(jobsDir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error(`refusing non-directory or symlink jobs folder: ${jobsDir}`);
  }
  const names = readdirSync(jobsDir).sort();
  if (names.length > MAX_JOB_FILES * 2) {
    throw new Error(`too many entries in ${jobsDir} (limit ${MAX_JOB_FILES * 2})`);
  }

  const jobNames = names.filter((n) => n.endsWith(".json") && !n.endsWith(".answers.json"));
  const answerSet = new Set(names.filter((n) => n.endsWith(".answers.json")));
  const seenIds = new Set();
  const entries = [];

  for (const name of jobNames) {
    const job = loadJobFile(join(jobsDir, name));
    if (seenIds.has(job.id)) {
      throw new Error(`duplicate job id "${job.id}"`);
    }
    seenIds.add(job.id);
    const answersName = `${job.id}.answers.json`;
    if (!answerSet.has(answersName)) {
      throw new Error(`missing companion answers file ${answersName}`);
    }
    answerSet.delete(answersName);
    const answers = loadAnswersFile(join(jobsDir, answersName), job);
    entries.push({ job, answers, file: name, answersFile: answersName });
  }

  if (answerSet.size > 0) {
    throw new Error(`orphan answers file(s): ${[...answerSet].join(", ")}`);
  }

  return entries;
}
