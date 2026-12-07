// The programs that deploy or reach out: the deployers, docker and the web tools.
// Its own file because they are one family whose every word that does something goes live or sends.
import { readOperands, readOptions, readsTemplateFile, readValues } from "./reads";
import { hasExactly, hasIn, hasNamed, live, optName, say, sends, thisMac, unknownProgram, v, type Verdict } from "./verdict";

/** Whether helm would look the chart `chart` up in a repository rather than read it from a folder (item 234b): its
 *  `LocateChart` reads a path that exists, and never looks one up that is written from here, the root or home (`./web`,
 *  `../c`, `/abs`, `~/c`). A name with a `/` that is none of those (`bitnami/nginx`, or `charts/web` with no such folder)
 *  is looked up in the person's repositories, which fetches the repository's index and the chart from the address the
 *  person's settings name for it; an address (`oci://`, `https://`) is fetched as written. A bare name is looked up only
 *  with `--repo`, which is not on the list. */
const fetchesChart = (chart: string | undefined) => chart !== undefined && !/^(\.|\/|~)/.test(chart) && chart.includes("/");

/** A program that deploys, and the words of its own that do not. */
export function deployer(name: string, words: string[]): Verdict | null {
  const sub = words[1] ?? "";
  const run = () => v("change", say("kit.say.run"), 2);
  const look = () => v("read", say("kit.say.read"));
  // A step that runs the project's own code and may reach the network with the person's sign-ins (item 293). `unknown`,
  // since no level may let it go alone and no kept rule may cover it, with words that say why it asks.
  const runsProject = () => v("unknown", say("kit.say.runsProject", { program: name }));
  // a read whose every option is on its list (item 234, `reads.ts`), for the programs read from one: any other asks
  const listed = (key: string) => (readOptions(key, words.slice(2)) ? look() : unknownProgram(name));
  switch (name) {
    case "wrangler":
      if (["deploy", "publish"].includes(sub) || (["pages", "versions"].includes(sub) && words[2] === "deploy") || (sub === "secret" && words[2] === "put")) return live();
      if (sub === "dev") return run();
      return ["whoami", "--version", "-v"].includes(sub) ? look() : unknownProgram(name);
    case "vercel":
      if (sub === "dev") return run();
      return ["whoami", "ls", "list", "--version", "inspect", "logs"].includes(sub) ? look() : live();
    case "netlify":
      if (sub === "dev") return run();
      if (sub === "deploy") return live();
      return sub === "status" ? look() : unknownProgram(name);
    case "firebase":
      if (sub === "deploy") return live();
      return ["emulators:start", "serve"].includes(sub) ? run() : unknownProgram(name);
    case "fly":
    case "flyctl":
    case "railway":
      if (["deploy", "up", "redeploy"].includes(sub)) return live();
      return ["status", "logs"].includes(sub) ? look() : unknownProgram(name);
    case "kubectl":
      // `-s` is its short `--server`, whose value need not be a link; a kubeconfig or kuberc it is pointed at can name a
      // program it runs for a key (`exec`) and the server it sends to
      if (hasNamed(words, "server", "s")) return sends();
      if (hasNamed(words, "kubeconfig", "kuberc")) return unknownProgram(name);
      // its cache and a profile are files it writes (a profile lands in the folder it runs in)
      if (hasNamed(words, "cache-dir", "profile-output") || words.some((w, i) => optName(w) === "profile" && (w.split("=")[1] ?? words[i + 1]) !== "none")) return v("change", say("kit.say.change"), "exact");
      // a secret's data is printed by `get` and its keys by `describe`: a key of a computer elsewhere, read as printenv is
      if (["get", "describe"].includes(sub) && words.slice(2).some((w) => !w.startsWith("-") && /(^|,)secrets?($|[,/.])/i.test(w))) return thisMac();
      // and so is any object a file or a kustomization names (a Secret among them, from stdin too), or a path of the API
      // asked for raw (item 120); the short ones are read in a bundle too (`-Rf`)
      if (["get", "describe"].includes(sub) && (hasNamed(words, "filename", "kustomize", "raw") || words.slice(2).some((w) => /^-[A-Za-z]*[fk]/.test(w)))) return thisMac();
      // an output kind that reads a file prints its text, from a path a second `=` hides from every path check (item 234)
      if (["get", "explain", "version"].includes(sub) && readValues(`kubectl ${sub}`, words.slice(2), "-o --output").some(readsTemplateFile)) return unknownProgram(name);
      if (["get", "describe", "logs", "explain", "version", "diff"].includes(sub)) return listed(`kubectl ${sub}`);
      return ["apply", "create", "delete", "replace", "patch", "rollout", "scale", "set", "edit", "run"].includes(sub) ? live() : unknownProgram(name);
    case "terraform":
    case "tofu":
      // its outputs, sensitive ones among them, are printed in plain text with `-json` or `-raw`, and `show -json` prints
      // every sensitive value of the state or the plan (item 120)
      if (sub === "output" || (sub === "show" && hasNamed(words, "json"))) return thisMac();
      // A plan is not a read (the owner, 6 Dec 2026, item 293): it runs the project's own configuration, which an agent
      // may have edited at Edits alone, and its providers and data sources reach the network with what the person is
      // signed in to. So it asks at every level, as a command nobody can read in advance does, and a saved plan (`-out`)
      // asks the same way rather than as a change that Edits and safe commands would let go.
      if (sub === "plan") return runsProject();
      // each by its own list: terraform's from its help, OpenTofu's from its source (item 234b)
      if (["validate", "show"].includes(sub)) return listed(`${name} ${sub}`);
      if (["apply", "destroy", "import"].includes(sub)) return live();
      return sub === "init" ? v("install", say("kit.say.update"), 2) : sub === "fmt" ? v("change", say("kit.say.format"), 2) : unknownProgram(name);
    case "pulumi":
      // `--show-secrets` prints the stack's secrets in plain text (item 120)
      if (hasNamed(words, "show-secrets")) return thisMac();
      // A preview runs the project's own program and asks the cloud what it would change, with the person's sign-ins:
      // not a read (the owner, 6 Dec 2026, item 293), so it asks at every level, a saved plan too.
      return sub === "preview" ? runsProject() : ["up", "destroy", "refresh"].includes(sub) ? live() : unknownProgram(name);
    case "helm":
      if (hasNamed(words, "kube-apiserver")) return sends();
      if (hasNamed(words, "kubeconfig")) return unknownProgram(name);
      // a post-renderer is a program it runs on what it renders; `--output-dir` writes what it renders into files
      if (hasNamed(words, "post-renderer")) return unknownProgram(name);
      if (hasNamed(words, "output-dir")) return v("change", say("kit.say.change"), "exact");
      // `status` with an output but the table prints the whole release, its values and the manifests it made (Secrets
      // among them), as `helm get all` does (item 120)
      if (sub === "status") {
        const at = words.findIndex((w) => ["o", "output"].includes(optName(w)) || /^-o./.test(w));
        const value = at < 0 ? "table" : words[at].includes("=") ? words[at].slice(words[at].indexOf("=") + 1) : /^-o./.test(words[at]) ? words[at].slice(2) : (words[at + 1] ?? "");
        if (value !== "table") return thisMac();
      }
      // `helm template [NAME] CHART`: its last word that is no option names the chart
      if (sub === "template" && fetchesChart(readOperands("helm template", words.slice(2)).at(-1))) return sends();
      if (["list", "status", "template", "lint"].includes(sub)) return listed(`helm ${sub}`);
      return ["install", "upgrade", "uninstall", "rollback"].includes(sub) ? live() : unknownProgram(name);
    case "serverless":
    case "sls":
    case "cdk":
      // a synth (and a diff, which synths first) runs the project's app and writes what it makes into a folder
      return ["deploy", "remove", "destroy"].includes(sub) ? live() : ["synth", "diff"].includes(sub) ? v("change", say("kit.say.build"), 2) : unknownProgram(name);
    case "eas":
    case "expo":
      return ["submit", "update", "publish"].includes(sub) ? live() : unknownProgram(name);
    case "heroku":
      return unknownProgram(name);
    default:
      return null;
  }
}

export function docker(words: string[]): Verdict {
  const sub = words[1] ?? "";
  if (sub === "push") return live();
  if (sub === "build") return v("change", say("kit.say.build"), 2);
  if (sub === "compose") {
    // Its own options come before the command, and several take a value (`-p ps up` runs `up` in a project named ps), so
    // the command is read only when it comes first.
    const act = words[2] ?? "";
    if (act.startsWith("-")) return unknownProgram("docker");
    // `config -o` saves what it prints into a file
    if (act === "config" && hasIn("", words.slice(3), "-o", "--output")) return v("change", say("kit.say.change"), "exact");
    // config prints the settings with every variable filled in from the person's environment, unless it only lists names
    if (act === "config" && !hasExactly(words.slice(3), "--services", "--volumes", "--profiles", "--images", "--networks")) return thisMac();
    // each read by its own list (item 234): `--environment` beside a listing prints the values all the same. `ls` lists the
    // engine's projects; ps, logs and config load the project's compose files, and Compose fetches what an `include` names
    // from a git repository or an OCI registry, by default since `COMPOSE_EXPERIMENTAL_GIT_REMOTE` and `..._OCI_REMOTE` are
    // on unless set to false (Compose 5.7.1's `pkg/remote`): an address anyone who can change the project can write, with
    // what they like in it, reached by a read (item 234b)
    if (["ps", "logs", "config", "ls"].includes(act)) return !readOptions(`${words[0]} compose ${act}`, words.slice(3)) ? unknownProgram("docker") : act === "ls" ? v("read", say("kit.say.read")) : sends();
    if (["up", "down", "build", "start", "stop", "restart"].includes(act)) return v("change", say("kit.say.run"), 3);
    return unknownProgram("docker");
  }
  // inspect prints a container's environment, keys among them, as printenv does
  if (sub === "inspect" || (["container", "image"].includes(sub) && words[2] === "inspect")) return thisMac();
  // by docker's own lists (item 234) and podman's (item 234b)
  if (["ps", "images", "logs", "version", "info"].includes(sub)) return readOptions(`${words[0]} ${sub}`, words.slice(2)) ? v("read", say("kit.say.read")) : unknownProgram("docker");
  if (["rm", "rmi", "prune"].includes(sub) || (["system", "volume", "image", "container"].includes(sub) && ["prune", "rm"].includes(words[2] ?? ""))) return v("delete", say("kit.say.delete"), "exact");
  return unknownProgram("docker");
}

/** curl and wget. Reading the network is not reading the project: a GET carries out whatever its address holds, and what it
 *  fetches can be written anywhere, so every request asks as anything that sends does. Only asking curl what it is reaches
 *  nothing. */
export function web(name: string, words: string[]): Verdict {
  if (name === "curl" && words.length === 2 && ["--version", "-V", "--help", "-h", "--manual", "-M"].includes(words[1])) return v("read", say("kit.say.read"));
  return sends();
}
