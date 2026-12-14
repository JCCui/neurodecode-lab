// Only installed inside the site's dedicated calculation or sandbox workers.
// Pyodide fetches compiled assets in parallel. Transient CDN disconnects can
// arrive after headers, so verify that the whole response is readable.
const ndFetch = self.fetch.bind(self);
async function ndRetry(fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn(i);
    } catch (error) {
      if (i === 3 || error.name === "AbortError") throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, 450 * 2 ** i + Math.random() * 250),
      );
    }
  }
}
self.fetch = (resource, opts) => {
  const path = new URL(resource.url || resource, self.location.href);
  if (!/\.(?:whl|zip|wasm|js|json|txt)$/.test(path.pathname))
    return ndFetch(resource, opts);
  return ndRetry(async (attempt) => {
    const response = await ndFetch(
      resource,
      attempt ? { ...opts, cache: "reload" } : opts,
    );
    if (!response.ok) throw Error("组件下载失败 " + response.status);
    await response.clone().arrayBuffer();
    return response;
  });
};
async function loadRuntimeScript(path) {
  await ndRetry(() => importScripts(path));
}

// A trusted worker for the fixed scientific kernels. No student code runs here.
const runtime = new URL("runtime/", self.location.href).href;
let interpreter,
  scipyLoaded = false,
  science = false,
  edf = false;
async function initialize() {
  if (!self.loadPyodide) await loadRuntimeScript(runtime + "pyodide.js");
  const py = await loadPyodide({ indexURL: runtime });
  const [code] = await Promise.all([
    fetch("kernel.txt").then((r) => {
      if (!r.ok) throw Error("计算模块不可用");
      return r.text();
    }),
    py.loadPackage("numpy"),
  ]);
  py.runPython(code);
  return py;
}
let queue = Promise.resolve();
self.onmessage = ({ data: request }) => {
  queue = queue.then(async () => {
    const { id, action, data } = request;
    const phase = (msg) => self.postMessage({ id, phase: msg });
    try {
      if (!interpreter) {
        phase("首次运行，正在加载 Python 与 NumPy…");
        interpreter = await initialize();
      }
      const task = data.config?.lab ?? data.q;
      const classify = [
        "paired",
        "mi",
        "p300",
        "Q06",
        "Q09",
        "Q11",
        "Q12",
      ].includes(task);
      if (
        !scipyLoaded &&
        (classify || ["signal", "file", "Q03"].includes(task))
      ) {
        phase("正在加载 SciPy 信号处理模块…");
        await interpreter.loadPackage("scipy");
        interpreter.runPython("import scipy\nfrom scipy import signal,linalg");
        scipyLoaded = true;
      }
      if (classify && !science) {
        phase("正在加载分类模块…");
        await interpreter.loadPackage("scikit-learn");
        interpreter.runPython(
          "import sklearn\nfrom sklearn.discriminant_analysis import LinearDiscriminantAnalysis as LDA\nfrom sklearn.metrics import confusion_matrix,average_precision_score",
        );
        science = true;
      }
      if (!edf && task === "file" && data.config.fmt === "edf") {
        const archive = await fetch("runtime/edfio.zip");
        if (!archive.ok) throw Error("EDF 读取模块加载失败");
        interpreter.unpackArchive(await archive.arrayBuffer(), "zip");
        edf = true;
      }
      phase("正在浏览器中计算…");
      interpreter.globals.set("_payload", JSON.stringify({ action, data }));
      try {
        const value = JSON.parse(
          interpreter.runPython("process_json(_payload)"),
        );
        self.postMessage({ id, value });
      } finally {
        interpreter.globals.delete("_payload");
      }
    } catch (e) {
      self.postMessage({
        id,
        value: {
          error: "计算组件未能完整加载，请检查网络后点重试。",
        },
      });
    }
  });
};
