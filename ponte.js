/* Ponte do Orbeliq na web: faz a "pasta do Drive" funcionar pela internet, sem mexer no código do Orbeliq.
   Roda depois do código do app e troca só as funções que dependiam da pasta conectada no computador. */
(function(){
  const EXEC = window.ORBELIQ_WEB.exec, PEDACO = 8 * 1024 * 1024, TTL = 20000;
  let ses = null, entrando = null;
  const post = async o => {
    const r = await fetch(EXEC, { method:"POST", body: JSON.stringify(o) });
    if (!r.ok) throw new Error("o Drive não respondeu (" + r.status + ")");
    return r.json();
  };
  const entrar = () => entrando = entrando || post({ op:"entrar", token: localStorage.getItem("ag.token") || "" })
    .then(j => { if (j.erro) throw new Error(j.erro); return ses = j; }).finally(() => { entrando = null; });
  async function api(op, o){
    if (!ses) await entrar();
    let j = await post({ ...o, op, s: ses.s });
    if (j.erro === "sessao"){ ses = null; await entrar(); j = await post({ ...o, op, s: ses.s }); }
    if (j.erro) throw new Error(j.erro);
    return j;
  }
  const nfc = s => String(s).normalize("NFC"), nao = n => new DOMException(`“${n}” não encontrado`, "NotFoundError");

  class Arq {
    constructor(x, pai){ this.kind = "file"; this.name = x.n; this.x = x; this.pai = pai; }
    async getFile(){   // só os dados; o conteúdo baixa se alguém realmente pedir
      const h = this, x = this.x; let b = null;
      const blob = async () => { if (!b){ const j = await api("baixa", { r:x.r }); const s = atob(j.b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); b = new File([u], x.n, { type:j.m }); } return b; };
      return { name:x.n, size:x.t, type:x.m, lastModified:+new Date(x.em), remoto:h, blob, arrayBuffer: async () => (await blob()).arrayBuffer(), text: async () => (await blob()).text() };
    }
    async createWritable(){
      const h = this;
      return { async write(b){ h.x = b.remoto ? (await api("copia", { r:b.remoto.x.r, para:h.pai.x.r, n:h.name })).item : await enviar(h.pai, h.name, b); h.pai.zera(); }, async close(){}, async abort(){} };
    }
    async move(dest, n){ const j = await api("move", { r:this.x.r, de:this.pai.x.r, para:dest.x.r, n }); this.pai.zera(); dest.zera(); this.x = j.item; this.pai = dest; this.name = n; }
  }
  class Pasta {
    constructor(x, pai){ this.kind = "directory"; this.name = x.n; this.x = x; this.pai = pai; this.c = null; }
    zera(){ this.c = null; }
    async itens(){
      if (!this.c || Date.now() - this.c.t > TTL){ const p = api("lista", { r:this.x.r }).then(j => j.itens.map(x => x.d ? new Pasta(x, this) : new Arq(x, this))); this.c = { t:Date.now(), p }; p.catch(() => this.zera()); }
      return this.c.p;
    }
    async acha(n, k){ const l = (await this.itens()).filter(h => h.kind === k), w = nfc(n); return l.find(h => nfc(h.name) === w) || l.find(h => nfc(h.name).toLowerCase() === w.toLowerCase()); }
    async getDirectoryHandle(n, o){
      const h = await this.acha(n, "directory"); if (h) return h; if (!o || !o.create) throw nao(n);
      const j = await api("pasta", { r:this.x.r, n:nfc(n) }); this.zera(); return new Pasta(j.item, this);
    }
    async getFileHandle(n, o){ const h = await this.acha(n, "file"); if (h) return h; if (!o || !o.create) throw nao(n); return new Arq({ n }, this); }
    async removeEntry(n){ this.zera(); const h = await this.acha(n, "file") || await this.acha(n, "directory"); if (!h) throw nao(n); await api("lixo", { r:h.x.r }); this.zera(); }
    async *entries(){ for (const h of await this.itens()) yield [h.name, h]; }
    async *keys(){ for (const h of await this.itens()) yield h.name; }
    async *values(){ for (const h of await this.itens()) yield h; }
    async queryPermission(){ return "granted"; }
    async requestPermission(){ return "granted"; }
    async move(dest, n){ const j = await api("move", { r:this.x.r, de:this.pai.x.r, para:dest.x.r, n }); this.pai.zera(); dest.zera(); this.x = j.item; this.pai = dest; this.name = n; }
  }

  /* ---------- envio em pedaços, direto para o Google; se a conexão cair, continua de onde parou ---------- */
  const b64 = async blob => { const u = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
  const espera = ms => new Promise(r => setTimeout(r, ms));
  let ativos = 0, trava = null;
  function barra(n, f){
    let el = document.getElementById("envioWeb");
    if (!el){ document.body.insertAdjacentHTML("beforeend", `<div id="envioWeb" role="status" style="position:fixed;left:16px;right:16px;bottom:calc(16px + env(safe-area-inset-bottom,0px));margin:auto;max-width:460px;z-index:99998;background:#0b2a4a;color:#fff;border-radius:14px;padding:14px 16px;font:15px/1.4 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.35)"><b></b><div style="height:6px;border-radius:3px;background:rgba(255,255,255,.25);margin:10px 0 6px"><i style="display:block;height:100%;width:0;border-radius:3px;background:#ff8a00"></i></div><small>Deixe o Orbeliq aberto na tela até terminar.</small></div>`); el = document.getElementById("envioWeb"); }
    el.querySelector("b").textContent = `Enviando ${n} · ${Math.round(f * 100)}%`; el.querySelector("i").style.width = f * 100 + "%";
  }
  window.addEventListener("beforeunload", e => { if (ativos){ e.preventDefault(); e.returnValue = ""; } });
  async function enviar(dir, nome, blob){
    ativos++; try { if (!trava && navigator.wakeLock) trava = await navigator.wakeLock.request("screen").catch(() => null); } catch {}
    try {
      const total = blob.size, ini = await api("envio", { r:dir.x.r, n:nfc(nome), tipo:blob.type || "application/octet-stream", tam:total, origem:location.origin });
      let de = 0, direto = true, erros = 0;
      const situacao = () => api("pedaco", { url:ini.url, r:dir.x.r, total });
      for (;;){
        barra(nome, total ? de / total : 0);
        const p = blob.slice(de, de + PEDACO);
        try {
          let res;
          if (direto && total){
            const r = await fetch(ini.url, { method:"PUT", body:p, headers:{ "Content-Range":`bytes ${de}-${de + p.size - 1}/${total}` } });
            if (r.status === 308 || r.status === 200 || r.status === 201) res = de + p.size >= total || r.status !== 308 ? await situacao() : { ate:de + p.size };
            else throw new Error("envio interrompido (" + r.status + ")");
          } else res = await api("pedaco", { url:ini.url, r:dir.x.r, de, total, b64: total ? await b64(p) : "" });
          if (res.item){ if (res.item.t !== total) throw Object.assign(new Error("o arquivo chegou incompleto no Drive. Envie de novo"), { fim:true }); barra(nome, 1); return res.item; }
          de = res.ate; erros = 0;
        } catch(e){
          if (e.fim || ++erros > 6) throw e;
          if (erros > 1) await espera(1500 * erros);
          if (e instanceof TypeError && navigator.onLine !== false && erros >= 2) direto = false;   // o Google não aceitou o envio direto: passa pelo servidor
          const s = await situacao().catch(() => null);
          if (s && s.item) return s.item; if (s) de = s.ate;
        }
      }
    } finally {
      if (!--ativos){ const el = document.getElementById("envioWeb"); if (el) el.remove(); if (trava){ trava.release().catch(() => {}); trava = null; } }
    }
  }

  /* ---------- troca das funções do app ---------- */
  let raiz = null;
  driveRoot = async function(mode){
    driveWhy = "";
    try { if (!raiz){ await entrar(); raiz = new Pasta({ n:"Marketing", r:ses.raiz, d:true }, null); } return raiz; }
    catch(e){ driveWhy = "web"; DRIVE_WHY.web = "Não consegui falar com o Google Drive: " + (e.message || e); if (mode !== "quiet") toast(DRIVE_WHY.web); return null; }
  };
  renderDriveBtn = async function(){ const b = document.getElementById("btnDrive"); if (b){ b.hidden = false; b.textContent = "☁️ Drive pela internet"; } };
  driveBtnClick = async function(){ raiz = null; toast(await driveRoot("quiet") ? "Google Drive funcionando. Pode enviar arquivos por aqui." : driveWhyText()); };
  moveAs = async function(entry, src, dest, nome){ await entry.move(dest, nome); };
  const mostra = showFile, MB = 1048576;
  const verNoDrive = x => `https://drive.google.com/${x.d ? "drive/folders/" + x.id : "file/d/" + x.id + "/view"}`;
  function janela(nome, texto, x){
    document.getElementById("modalRoot").insertAdjacentHTML("beforeend", `<div class="overlay" id="ovw"><div class="modal" style="width:min(520px,100%)"><h2>${esc(nome)}</h2><p class="hint">${esc(texto)}</p>
      <div class="actions"><button type="button" class="ghost" data-x>Fechar</button><a class="primary" href="${esc(verNoDrive(x))}" target="_blank" rel="noopener" data-x>▶ Abrir no Google Drive</a></div></div></div>`);
    const ov = document.getElementById("ovw"); ov.onclick = e => { if (e.target === ov || e.target.closest("[data-x]")) setTimeout(() => ov.remove(), 0); };
  }
  showFile = async function(f){
    if (!f.remoto) return mostra(f);
    const leve = f.size <= 15 * MB && (/^(image\/|text\/|application\/pdf)/.test(f.type) || /\.(txt|srt|vtt|csv|md|json)$/i.test(f.name));
    if (leve) try { toast("Abrindo…"); return mostra(await f.blob()); } catch {}
    janela(f.name, "O arquivo abre no Google Drive, com a conta solarprime.mkt.", f.remoto.x);
  };
  const abreOriginal = openDrivePath;
  openDrivePath = async function(path){
    const root = await driveRoot("pick"); if (!root) return;
    try { const e = await entryAt(root, path); if (e.file) return showFile(await e.file.getFile()); } catch { return toast("Não achei esse arquivo no Drive. Ele pode ter sido movido ou renomeado."); }
    return abreOriginal(path);
  };

  /* versão nova: o app só confere sozinho quando abre como arquivo; aqui a ponte confere */
  async function versao(){
    if (newVersion || !S.token) return;
    try { const v = ((await codeRaw("versao.txt")) || "").trim(); if (v && orbeliqVerNum(v) > orbeliqVerNum(APP_VERSION)){ window.ORBELIQ_LATEST = v; newVersion = true; tryReload(); } } catch {}
  }
  setInterval(versao, 180000);
  renderDriveBtn();
  window.PONTE = { api, driveRoot, enviar };
})();
