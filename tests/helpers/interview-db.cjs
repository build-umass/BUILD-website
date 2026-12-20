const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function isolatedInterviewUrl(databaseUrl) {
  if (!databaseUrl) return undefined;
  const isolatedDatabase = new URL(databaseUrl);
  assert.equal(isolatedDatabase.hostname, "localhost");
  assert.match(isolatedDatabase.pathname, /^\/build_interview(?:_[a-z0-9]+)?$/);
  assert.match(
    isolatedDatabase.searchParams.get("host") ?? "",
    /^\/tmp\/build-interview-pg\.[a-zA-Z0-9]+$/,
  );
  return databaseUrl;
}

const root = path.resolve(__dirname, "../..");

function load(relative) {
  const filename = path.resolve(root, relative);
  if (require.cache[filename]) return require.cache[filename].exports;
  const instance = new Module(filename, module);
  instance.filename = filename;
  instance.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = instance.require.bind(instance);
  instance.require = (name) => {
    const localPath = name.startsWith("@/")
      ? path.join(root, "src", name.slice(2))
      : name.startsWith(".")
        ? path.resolve(path.dirname(filename), name)
        : null;
    const target = localPath && `${localPath}.ts`;
    return target && fs.existsSync(target)
      ? load(target)
      : originalRequire(name);
  };
  require.cache[filename] = instance;
  instance._compile(
    ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
    }).outputText,
    filename,
  );
  return instance.exports;
}

module.exports = { isolatedInterviewUrl, load };
