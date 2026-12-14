const base=new URL(".",document.currentScript.src);
let used = false;
addEventListener("message", async (e) => {
  if (
    used ||
    e.source !== parent ||
    ![base.origin, base.origin.replace("127.0.0.1", "localhost")].includes(
      e.origin,
    ) ||
    !e.ports[0]
  )
    return;
  const { q, code, review, extra } = e.data || {};
  if (
    !["Q02", "Q07"].includes(q) ||
    typeof code !== "string" ||
    code.length > 12000 ||
    typeof extra !== "boolean" ||
    typeof review !== "boolean"
  )
    return;
  used = true;
  const channel = e.ports[0];
  try {
    const js = await (await fetch(new URL("worker.js",base))).text();
    const url = URL.createObjectURL(
      new Blob([js.replaceAll("__RUNNER__",base.href.slice(0,-1))], { type: "text/javascript" }),
    );
    const w = new Worker(url);
    const finish = (value) => {
      w.terminate();
      URL.revokeObjectURL(url);
      channel.postMessage(value);
    };
    w.onerror = () =>
      finish({ error: "隔离执行器初始化失败，请检查本机离线包" });
    w.onmessage = (event) => {
      const msg = event.data;
      if (typeof msg !== "string" || msg.length > 20000)
        return finish({ error: "输出过长" });
      if (msg === "ready") {
        channel.postMessage({ ready: true });
        return;
      }
      try {
        finish(JSON.parse(msg));
      } catch {
        finish({ error: "无效的执行结果" });
      }
    };
    channel.onmessage = () => finish({ error: "已取消" });
    w.postMessage({ q, code, review, extra });
  } catch {
    channel.postMessage({ error: "运行资源不可用" });
  }
});
