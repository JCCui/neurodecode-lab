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

// This worker belongs to an opaque sandbox. It never receives user EEG.
self.onmessage = async ({ data }) => {
  try {
    const dir = "__RUNNER__/";
    await loadRuntimeScript(dir + "pyodide.js");
    const py = await loadPyodide({
      indexURL: dir,
      stdout: () => {},
      stderr: () => {},
    });
    await py.loadPackage("numpy");
    py.globals.set("task_json", JSON.stringify(data));
    self.postMessage("ready");
    const result = py.runPython(`
import numpy as np, json, contextlib
task=json.loads(task_json)
q=task['q']
class Output:
    def __init__(self): self.value=""
    def write(self,v):
        if len(self.value)+len(v)>2000: raise ValueError('输出超过 2000 字符')
        self.value+=v
    def flush(self): pass
out=Output()
rows=[]
g={'np':np}
def run():
    exec(compile(task['code'],'<练习>','exec'),g)
    fn=g['peak_hz' if q=='Q02' else 'trial_cov']
    def check(title,args,expected,tip):
        ok=False
        try:
            actual=fn(*args)
            v=np.asarray(actual)
            ok=expected is not None and v.dtype.kind in 'fiu' and v.shape==np.shape(expected) and np.isfinite(v).all() and np.allclose(v,expected,rtol=0,atol=1e-6)
            got=str(actual)[:260]
            if q=='Q07' and expected is not None and v.shape!=expected.shape:
                got=str(v.shape);tip=f"需要 {expected.shape} 通道协方差，得到 {v.shape}，检查变量轴。"
        except Exception as e:
            got=type(e).__name__+' '+str(e)[:120]
            ok=expected is None and isinstance(e,ValueError)
        rows.append(dict(title=title,got=got,expected='ValueError' if expected is None else str(expected)[:260],ok=bool(ok),tip='通过' if ok else tip))
    if q=='Q02':
        for fs,n,f in ([(200,500,12) if task['review'] else (256,512,10)]+([(125,375,13),(100,200,8)] if task['extra'] else [])):
            t=np.arange(n)/fs
            x=5+np.sin(2*np.pi*f*t)
            if f==8:x+=np.sin(2*np.pi*22*t)
            check(f"{fs} Hz / {n} 点",(x,fs),f,"去直流，频点转换成 Hz，并列取低频。")
        if task['extra']:
            for x,fs in [(np.ones(8),16),(np.array([1,np.nan]),32),(np.ones((2,3)),32),(np.arange(5),0),(np.array([1j,2j]),32)]:
                check("无效输入 "+str(x)[:24],(x,fs),None,"检查维度、有限实数、常量和采样率。")
    else:
        for x in ([np.array([[2,4,6],[1,3,5]] if task['review'] else [[1,2,3],[2,4,6]],float)]+([np.random.default_rng(42).normal(4,2,(8,512)),np.arange(5.)[None,:]] if task['extra'] else [])):
            check(str(x.shape),(x,),np.atleast_2d(np.cov(x)),"检查逐行均值和 T−1。")
        if task['extra']:
            check("T = 1",(np.ones((2,1)),),None,"少于 2 点须抛出 ValueError。")
with contextlib.redirect_stdout(out),contextlib.redirect_stderr(out):
    run()
json.dumps(dict(rows=rows,ok=all(v['ok'] for v in rows),log=out.value),ensure_ascii=False)
`);
    self.postMessage(result);
  } catch (e) {
    self.postMessage(JSON.stringify({ error: String(e).slice(-1200) }));
  }
};
