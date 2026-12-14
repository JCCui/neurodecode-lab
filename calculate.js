// A trusted worker for the fixed scientific kernels. No student code runs here.
const runtime = new URL("runtime/", self.location.href).href;
let interpreter,
  science = false,
  edf = false;
async function initialize() {
  importScripts(runtime + "pyodide.js");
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
      if (
        !science &&
        !["cca", "Q01", "Q02", "Q04", "Q05", "Q07", "Q08", "Q10"].includes(task)
      ) {
        phase("正在加载信号处理与分类模块…");
        await interpreter.loadPackage("scikit-learn");
        interpreter.runPython(
          "import scipy, sklearn\nfrom scipy import signal,linalg\nfrom sklearn.discriminant_analysis import LinearDiscriminantAnalysis as LDA\nfrom sklearn.metrics import confusion_matrix,average_precision_score",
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
          error: "加载或计算失败，请刷新页面重试。" + String(e).slice(-160),
        },
      });
    }
  });
};
