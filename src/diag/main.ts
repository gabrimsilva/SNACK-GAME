/**
 * Página de diagnóstico (http://localhost:5173/diagnostico.html).
 *
 *   /diagnostico.html                 → padrão de teste 1080×1920 (use como fonte Navegador no OBS)
 *   /diagnostico.html?modo=analisar   → analisa uma captura (imagem colada/aberta) ou a câmera virtual
 *
 * Isolada do jogo: não importa nada de src/game, src/ai, src/render nem src/ui.
 */
import {
  FIDUCIALS,
  PATCHES,
  PATTERN_H,
  PATTERN_W,
  SHARP_ZONES,
  drawPattern,
  hexToRgb,
  modulation,
  summarize,
  type Pair,
  type RGB,
} from './colorDiag';

const params = new URLSearchParams(location.search);
if (params.get('modo') === 'analisar') analyzer();
else pattern();

// ------------------------------------------------------------------ padrão

function pattern() {
  const canvas = document.createElement('canvas');
  canvas.id = 'padrao';
  canvas.width = PATTERN_W;
  canvas.height = PATTERN_H;
  document.body.appendChild(canvas);
  const aviso = document.createElement('div');
  aviso.id = 'aviso';
  document.body.appendChild(aviso);

  const fit = () => {
    const dpr = window.devicePixelRatio || 1;
    const exact = window.innerWidth === PATTERN_W && window.innerHeight === PATTERN_H && dpr === 1;
    // 1:1 quando a janela é 1080×1920 (fonte Navegador do OBS); senão só reduz para caber.
    const s = exact ? 1 : Math.min(window.innerWidth / PATTERN_W, window.innerHeight / PATTERN_H);
    canvas.style.width = `${PATTERN_W * s}px`;
    canvas.style.height = `${PATTERN_H * s}px`;
    aviso.hidden = exact;
    aviso.textContent = `Pré-visualização ${window.innerWidth}×${window.innerHeight} @${dpr}x — no OBS use a fonte Navegador em 1080×1920.`;
  };
  fit();
  window.addEventListener('resize', fit);

  const ctx = canvas.getContext('2d', { alpha: false })!;
  let frame = 0;
  let fps = 60;
  let last = performance.now();
  const loop = (t: number) => {
    const dt = t - last;
    last = t;
    if (dt > 0 && dt < 1000) fps = fps * 0.95 + (1000 / dt) * 0.05;
    drawPattern(ctx, frame++, fps);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

// ------------------------------------------------------------------ analisador

interface Mapping {
  ax: number;
  bx: number;
  ay: number;
  by: number;
}

function analyzer() {
  const root = document.createElement('div');
  root.id = 'analise';
  root.innerHTML = `
    <h1>Diagnóstico de cor e nitidez da transmissão</h1>
    <p class="muted">Compara uma captura do padrão de teste (<code>/diagnostico.html</code>) com as cores exatas do jogo.
      Nada é enviado para fora deste computador.</p>
    <div class="row">
      <label class="btn">Abrir imagem…<input id="arquivo" type="file" accept="image/*" hidden></label>
      <span class="muted">ou cole (Ctrl+V) uma captura de tela</span>
    </div>
    <div class="row">
      <select id="cams"><option value="">— câmera —</option></select>
      <button id="usarCam">Analisar câmera (ex.: OBS Virtual Camera)</button>
      <button id="pararCam" hidden>Parar câmera</button>
    </div>
    <p id="passo" class="muted">Abra uma imagem ou escolha a câmera.</p>
    <div class="cols">
      <div><canvas id="view"></canvas><p id="info" class="muted"></p></div>
      <div id="resultado"></div>
    </div>`;
  document.body.appendChild(root);

  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const view = $<HTMLCanvasElement>('view');
  const vctx = view.getContext('2d', { willReadFrequently: true })!;
  const passo = $('passo');
  const info = $('info');
  const resultado = $('resultado');

  let clicks: Array<[number, number]> = [];
  let stream: MediaStream | null = null;
  let timer = 0;

  // ---- imagem
  const loadImage = (blob: Blob) => {
    stopCam();
    const img = new Image();
    img.onload = () => {
      view.width = img.naturalWidth;
      view.height = img.naturalHeight;
      vctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(img.src);
      clicks = [];
      info.textContent = `Imagem ${img.naturalWidth}×${img.naturalHeight}.`;
      // Captura exatamente do tamanho do padrão: mapeia direto.
      if (img.naturalWidth === PATTERN_W && img.naturalHeight === PATTERN_H) {
        passo.textContent = 'Imagem 1080×1920: analisada direto (clique nos marcadores para refazer).';
        analyze({ ax: 1, bx: 0, ay: 1, by: 0 });
      } else {
        passo.innerHTML = 'Clique no centro do <b>quadrado branco superior esquerdo</b> do padrão.';
      }
    };
    img.src = URL.createObjectURL(blob);
  };
  $<HTMLInputElement>('arquivo').addEventListener('change', (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) loadImage(f);
  });
  window.addEventListener('paste', (e) => {
    const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
    const f = item?.getAsFile();
    if (f) loadImage(f);
  });

  view.addEventListener('click', (e) => {
    if (stream) return;
    const r = view.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * view.width;
    const y = ((e.clientY - r.top) / r.height) * view.height;
    clicks.push(refine(x, y));
    if (clicks.length === 1) {
      passo.innerHTML = 'Agora clique no centro do <b>quadrado branco inferior direito</b>.';
    } else {
      const [[x1, y1], [x2, y2]] = clicks;
      clicks = [];
      const ax = (x2 - x1) / (FIDUCIALS.br[0] - FIDUCIALS.tl[0]);
      const ay = (y2 - y1) / (FIDUCIALS.br[1] - FIDUCIALS.tl[1]);
      if (ax <= 0 || ay <= 0) {
        passo.textContent = 'Ordem dos cliques invertida — comece pelo superior esquerdo.';
        return;
      }
      passo.textContent = 'Analisado. Clique novamente nos dois marcadores para refazer.';
      analyze({ ax, bx: x1 - ax * FIDUCIALS.tl[0], ay, by: y1 - ay * FIDUCIALS.tl[1] });
    }
  });

  /** Centraliza o clique no centroide do marcador branco mais próximo. */
  function refine(x: number, y: number): [number, number] {
    const r = Math.max(12, Math.round(Math.min(view.width, view.height) * 0.03));
    const x0 = Math.max(0, Math.round(x - r));
    const y0 = Math.max(0, Math.round(y - r));
    const w = Math.min(view.width - x0, 2 * r);
    const h = Math.min(view.height - y0, 2 * r);
    const d = vctx.getImageData(x0, y0, w, h).data;
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const k = (j * w + i) * 4;
        if (0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2] > 140) {
          sx += i;
          sy += j;
          n++;
        }
      }
    return n > 4 ? [x0 + sx / n + 0.5, y0 + sy / n + 0.5] : [x, y];
  }

  // ---- câmera
  const cams = $<HTMLSelectElement>('cams');
  const listCams = async () => {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    cams.innerHTML = '<option value="">— câmera —</option>';
    for (const d of devs) {
      const o = document.createElement('option');
      o.value = d.deviceId;
      o.textContent = d.label || `câmera ${cams.length}`;
      if (/obs/i.test(d.label)) o.selected = true;
      cams.appendChild(o);
    }
  };
  listCams().catch(() => {});
  function stopCam() {
    clearInterval(timer);
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    $('pararCam').hidden = true;
  }
  $('pararCam').addEventListener('click', () => {
    stopCam();
    passo.textContent = 'Câmera parada (último quadro mantido).';
  });
  $('usarCam').addEventListener('click', async () => {
    stopCam();
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          deviceId: cams.value ? { exact: cams.value } : undefined,
          width: { ideal: PATTERN_W },
          height: { ideal: PATTERN_H },
          frameRate: { ideal: 30 },
        },
      });
    } catch (err) {
      passo.textContent = `Não foi possível abrir a câmera: ${(err as Error).message}`;
      return;
    }
    await listCams().catch(() => {});
    $('pararCam').hidden = false;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    const track = stream.getVideoTracks()[0];
    // Taxa real de quadros recebidos.
    let frames = 0;
    let t0 = performance.now();
    let rate = 0;
    const onFrame = () => {
      frames++;
      const t = performance.now();
      if (t - t0 >= 1000) {
        rate = (frames * 1000) / (t - t0);
        frames = 0;
        t0 = t;
      }
      if (stream) video.requestVideoFrameCallback(onFrame);
    };
    if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(onFrame);
    passo.textContent = 'Analisando a câmera a cada segundo (o OBS precisa mostrar o padrão em tela cheia).';
    timer = window.setInterval(() => {
      if (!video.videoWidth) return;
      view.width = video.videoWidth;
      view.height = video.videoHeight;
      vctx.drawImage(video, 0, 0);
      const s = track.getSettings();
      info.textContent =
        `Câmera "${track.label}": ${video.videoWidth}×${video.videoHeight}` +
        `${s.frameRate ? ` · pedida ${Math.round(s.frameRate)} FPS` : ''}` +
        `${rate ? ` · recebendo ${rate.toFixed(1)} FPS` : ''}.`;
      analyze({ ax: video.videoWidth / PATTERN_W, bx: 0, ay: video.videoHeight / PATTERN_H, by: 0 });
    }, 1000);
  });

  // ---- análise
  // Pré-visualizações de câmera costumam ser espelhadas (o TikTok LIVE Studio
  // espelha a fonte Câmera): testa as duas orientações e fica com a que
  // melhor reproduz o padrão.
  function analyze(m: Mapping) {
    const img = vctx.getImageData(0, 0, view.width, view.height);
    const mirrored: Mapping = { ax: -m.ax, bx: m.ax * PATTERN_W + m.bx, ay: m.ay, by: m.by };
    const a = measure(img, m);
    const b = measure(img, mirrored);
    const useB = b.sum.ranked[0].err < a.sum.ranked[0].err;
    render(useB ? b : a, useB ? mirrored : m, useB);
  }

  function measure(img: ImageData, m: Mapping) {
    const px = (x: number, y: number): RGB => {
      const ix = Math.min(img.width - 1, Math.max(0, Math.round(m.ax * x + m.bx - 0.5)));
      const iy = Math.min(img.height - 1, Math.max(0, Math.round(m.ay * y + m.by - 0.5)));
      const k = (iy * img.width + ix) * 4;
      return [img.data[k], img.data[k + 1], img.data[k + 2]];
    };
    // média do miolo (50%) de cada amostra
    const pairs: Pair[] = PATCHES.map((p) => {
      const acc = [0, 0, 0];
      let n = 0;
      const stepX = Math.max(1, p.w / 2 / 12);
      const stepY = Math.max(1, p.h / 2 / 12);
      for (let y = p.y + p.h / 4; y < p.y + (3 * p.h) / 4; y += stepY)
        for (let x = p.x + p.w / 4; x < p.x + (3 * p.w) / 4; x += stepX) {
          const c = px(x, y);
          acc[0] += c[0];
          acc[1] += c[1];
          acc[2] += c[2];
          n++;
        }
      return { id: p.id, kind: p.kind, expected: hexToRgb(p.hex), observed: acc.map((v) => Math.round(v / n)) as RGB };
    });
    const sum = summarize(pairs);

    // nitidez: percorre o miolo de cada zona na direção das listras, pixel a pixel da captura
    const sharp = SHARP_ZONES.map((z) => {
      const vals: number[] = [];
      const scale = Math.abs(z.dir === 'v' ? m.ax : m.ay);
      const n = Math.max(4, Math.floor(z.w * 0.8 * scale));
      for (let i = 0; i < n; i++) {
        const t = i / scale;
        const [x, y] = z.dir === 'v' ? [z.x + z.w * 0.1 + t, z.y + z.h / 2] : [z.x + z.w / 2, z.y + z.h * 0.1 + t];
        const c = px(x, y);
        vals.push(z.kind === 'luma' ? 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] : c[0] - c[2]);
      }
      return { z, mod: modulation(vals, z.kind) };
    });
    return { pairs, sum, sharp };
  }

  function render({ pairs, sum, sharp }: ReturnType<typeof measure>, m: Mapping, mirrored: boolean) {
    const rgbHex = (c: RGB) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    const f1 = (v: number) => v.toFixed(1);
    const scaleTxt = `${f1(Math.abs(m.ax) * PATTERN_W)}×${f1(m.ay * PATTERN_H)} px na captura (${pct(Math.abs(m.ax))} do original)`;
    resultado.innerHTML = `
      ${mirrored ? '<div class="box v-conversao">Imagem <b>espelhada</b> (esquerda ↔ direita) — analisada já desespelhada.</div>' : ''}
      <div class="box"><b class="v-${sum.verdict}">${sum.verdictText}</b>
        <div class="muted">Erro médio sem conversão: ${f1(sum.directErr)} · melhor hipótese: ${f1(sum.ranked[0].err)} (RGB 0–255; &lt; 6 ≈ igual)</div></div>
      <div class="box"><b>Hipóteses de conversão</b> (menor erro = mais provável)
        <table>${sum.ranked
          .slice(0, 6)
          .map((r) => `<tr><td>${f1(r.err)}</td><td>${r.h.label}</td></tr>`)
          .join('')}</table></div>
      <div class="box"><b>Tons e contraste</b>
        <table>
          <tr><td>Preto (0) chega como</td><td>${f1(sum.black)}</td><td class="muted">≈ 0 correto; ≈ 16 = intervalo limitado lido como completo</td></tr>
          <tr><td>Branco (255) chega como</td><td>${f1(sum.white)}</td><td class="muted">≈ 255 correto; ≈ 235 = intervalo limitado lido como completo</td></tr>
          <tr><td>Degraus escuros 0…24 distintos</td><td>${sum.darkStepsDistinct} de 7</td><td class="muted">menos de 5 = sombras esmagadas (completo lido como limitado, ou realce)</td></tr>
          <tr><td>Saturação</td><td>${pct(sum.saturation)}</td><td class="muted">100% = igual; abaixo = desbotado</td></tr>
          <tr><td>Desvio médio R / G / B</td><td>${sum.bias.map(f1).join(' / ')}</td><td class="muted">G positivo e R/B negativos = tom esverdeado</td></tr>
        </table></div>
      <div class="box"><b>Nitidez</b> <span class="muted">${scaleTxt}</span>
        <table>${sharp
          .map((s) => `<tr><td>${s.z.label}</td><td>${Number.isNaN(s.mod) ? '—' : pct(s.mod)}</td></tr>`)
          .join('')}</table>
        <div class="muted">Só é confiável com a captura em tamanho real (100%). P/B ruim = redimensionamento/compressão;
          P/B bom com verm/azul ruim = subamostragem de cor (4:2:0 ou 4:2:2).</div></div>
      <div class="box"><b>Cores (esperado → recebido)</b>
        <table>${pairs
          .filter((p) => !p.id.startsWith('cinza') || ['cinza0', 'cinza16', 'cinza128', 'cinza235', 'cinza255'].includes(p.id))
          .map(
            (p) =>
              `<tr><td>${PATCHES.find((q) => q.id === p.id)!.label}</td>` +
              `<td><span class="sw" style="background:${rgbHex(p.expected)}"></span> ${rgbHex(p.expected)}</td>` +
              `<td><span class="sw" style="background:${rgbHex(p.observed)}"></span> ${rgbHex(p.observed)}</td></tr>`,
          )
          .join('')}</table></div>`;
  }
}
