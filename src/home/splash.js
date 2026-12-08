// Home page: runs the splash, hands over to the title, and keeps the bead backdrop moving.
// Also wires up the tuning bar, which stays hidden until x is pressed.

import * as Marble from './marble.js';
import * as MarbleHDR from './marble-hdr.js';

const { SCENES } = Marble;

function main() {
	const html = document.documentElement;
	const canvas = document.getElementById('beads');


	const store = {
		get(k) { try { return localStorage.getItem('sqdk.splash.' + k); } catch (e) { return null; } },
		set(k, v) { try { localStorage.setItem('sqdk.splash.' + k, v); } catch (e) {} },
	};

	// ---------- theme: the device setting, unless overridden in the tuning bar ----------
	const hostTheme = html.getAttribute('data-theme');
	const media = matchMedia('(prefers-color-scheme: dark)');
	let themeChoice = store.get('theme') || 'auto';
	const theme = () => {
		const t = html.getAttribute('data-theme');
		if (t === 'light' || t === 'dark') return t;
		return media.matches ? 'dark' : 'light';
	};
	function applyTheme() {
		if (themeChoice === 'auto') {
			if (hostTheme) html.setAttribute('data-theme', hostTheme);
			else html.removeAttribute('data-theme');
		} else html.setAttribute('data-theme', themeChoice);
		document.querySelectorAll('[data-theme-choice]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.themeChoice === themeChoice));
		redraw = true;
	}
	document.querySelectorAll('[data-theme-choice]').forEach((b) =>
		b.addEventListener('click', () => {
			themeChoice = b.dataset.themeChoice;
			store.set('theme', themeChoice);
			applyTheme();
		}),
	);
	media.addEventListener('change', () => (redraw = true));

	let hdrReady = null; // resolves once the HDR canvas is ready, when HDR is the starting choice
	let hdr = 1, hdrScene = null, hdrCanvas = null; // experimental HDR canvas, set up further down

	// ---------- tuning bar: hidden until x is pressed ----------
	const bar = document.getElementById('proto');
	addEventListener('keydown', (e) => {
		if (e.key !== 'x' && e.key !== 'X') return;
		if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
		bar.hidden = !bar.hidden;
		if (bar.hidden && !document.getElementById('prof').hidden) document.getElementById('prof-toggle').click();
	});

	// ---------- scene choice ----------
	let sceneId = SCENES[store.get('finish')] ? store.get('finish') : 'marble';
	const sceneSeg = document.getElementById('scene-seg');
	for (const id of Object.keys(SCENES)) {
		const b = document.createElement('button');
		b.type = 'button';
		b.textContent = SCENES[id].name;
		b.dataset.scene = id;
		b.addEventListener('click', () => {
			sceneId = id;
			store.set('finish', id);
			markScene();
			replaySplash();
		});
		sceneSeg.appendChild(b);
	}
	function markScene() {
		sceneSeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.scene === sceneId));
	}

	// ---------- the splash ----------
	const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
	const coarse = matchMedia('(pointer: coarse)').matches;
	const SPLASH_MS = 1600;
	const INTRO_MS = 2800;
	// Never render below one canvas pixel per CSS pixel: softer than that looks blocky.
	const MIN_PIXELS = Math.min(innerWidth * innerHeight, 1000000);
	const savedBudget = Number(store.get('pixels')) || 0; // what this device settled on last time
	let budget = Math.max(savedBudget || (coarse ? 1400000 : 2000000), MIN_PIXELS);
	const scene = Marble.create(canvas, budget);

	let splash = html.classList.contains('splash');
	const endSplash = () => {
		if (!splash) return;
		splash = false;
		html.classList.remove('splash');
	};
	const ease = (x) => 1 - Math.pow(1 - Math.min(Math.max(x, 0), 1), 3);

	let seed = Math.random() * 900;
	let start = 0, lastDraw = 0, redraw = true;

	function replaySplash() {
		seed = Math.random() * 900;
		start = 0;
		splash = !still;
		html.classList.toggle('splash', splash);
		redraw = true;
		if (typeof prof !== 'undefined') prof.note('replay ' + sceneId);
	}
	document.getElementById('replay').addEventListener('click', replaySplash);
	addEventListener('pointerdown', (e) => {
		if (!e.target.closest('.proto, .prof')) endSplash();
	});
	addEventListener('keydown', (e) => {
		if (!e.target.closest || !e.target.closest('.proto, .prof')) endSplash();
	});

	markScene();
	applyTheme();

	if (!scene) {
		canvas.remove();
		endSplash();
		return;
	}
	addEventListener('resize', () => { scene.resize(); if (hdrScene) hdrScene.resize(); redraw = true; });
	// ---------- profiler (in the tuning bar) ----------
	// Records every animation callback: how long since the last one, whether a frame was drawn,
	// how long the draw call took on the main thread and, where the browser allows it, on the GPU.
	const prof = (() => {
		const gl = scene.gl;
		const ext = gl.getExtension('EXT_disjoint_timer_query');
		const dbg = gl.getExtension('WEBGL_debug_renderer_info');
		const gpuName = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
		let on = false, t0 = 0, last = 0, rows = [], events = [], pending = [], longTasks = [];
		const note = (what) => { if (on) events.push([Math.round(performance.now() - t0), what]); };
		const reset = () => { t0 = performance.now(); last = 0; rows = []; events = []; pending = []; longTasks = []; note('start ' + canvas.width + 'x' + canvas.height); };
		try {
			new PerformanceObserver((list) => {
				if (on) for (const e of list.getEntries()) longTasks.push([Math.round(e.startTime - t0), Math.round(e.duration)]);
			}).observe({ entryTypes: ['longtask'] });
		} catch (e) {}
		document.addEventListener('visibilitychange', () => note(document.hidden ? 'hidden' : 'visible'));
		const q = (arr, f) => (arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * f))] : 0);
		const stats = (arr) => {
			const a = arr.slice().sort((x, y) => x - y);
			return a.length ? `n=${a.length} median=${q(a, 0.5).toFixed(1)} p95=${q(a, 0.95).toFixed(1)} p99=${q(a, 0.99).toFixed(1)} max=${a[a.length - 1].toFixed(1)}` : 'n=0';
		};
		const report = () => {
			const phase = (name, sel) => {
				const r = rows.filter(sel);
				const drawn = r.filter((x) => x.drawn);
				const med = q(r.map((x) => x.gap).sort((a, b) => a - b), 0.5) || 16.7;
				const drawGaps = [];
				let prev = null;
				for (const x of drawn) { if (prev !== null) drawGaps.push(x.t - prev); prev = x.t; }
				const gpu = drawn.filter((x) => x.gpu >= 0).map((x) => x.gpu);
				const out = [`[${name}]`, ` callbacks ms: ${stats(r.map((x) => x.gap))}`, ` between drawn frames ms: ${stats(drawGaps)}`, ` draw call (main thread) ms: ${stats(drawn.map((x) => x.cpu))}`];
				if (gpu.length) out.push(` draw (GPU) ms: ${stats(gpu)}`);
				const hitches = r.filter((x) => x.gap > Math.max(med * 1.8, med + 12));
				out.push(` hitches (callback gap > ${Math.max(med * 1.8, med + 12).toFixed(0)} ms): ${hitches.length}`);
				for (const h of hitches.slice(0, 40)) out.push(`  t=${(h.t / 1000).toFixed(2)}s gap=${h.gap.toFixed(0)} cpu=${h.cpu.toFixed(1)}${h.gpu >= 0 ? ' gpu=' + h.gpu.toFixed(1) : ''} ${h.w}x${h.h}`);
				return out.join('\n');
			};
			const secs = [];
			for (const r of rows) {
				const s = Math.floor(r.t / 1000);
				secs[s] = secs[s] || { n: 0, max: 0 };
				if (r.drawn) secs[s].n++;
				secs[s].max = Math.max(secs[s].max, r.gap);
			}
			return [
				'sqdk splash profile',
				`ua: ${navigator.userAgent}`,
				`gpu: ${gpuName}`,
				`viewport: ${innerWidth}x${innerHeight} dpr ${devicePixelRatio} canvas ${canvas.width}x${canvas.height}`,
				`finish: ${sceneId} theme: ${theme()} reduced-motion: ${still} gpu-timer: ${!!ext}`,
				`recorded: ${((performance.now() - t0) / 1000).toFixed(1)} s`,
				phase('splash', (x) => x.splash),
				phase('backdrop', (x) => !x.splash),
				'events: ' + (events.map((e) => `${(e[0] / 1000).toFixed(2)}s ${e[1]}`).join(' | ') || 'none'),
				'long main-thread tasks (start s, ms): ' + (longTasks.map((l) => `${(l[0] / 1000).toFixed(2)}:${l[1]}`).join(' ') || 'none seen'),
				'per second (frames drawn / worst gap ms): ' + Array.from(secs, (s, i) => (s ? `${i}s ${s.n}/${s.max.toFixed(0)}` : `${i}s 0/-`)).join(' | '),
			].join('\n');
		};
		return {
			get on() { return on; },
			set(v) { on = v; if (v) reset(); },
			reset,
			note,
			report,
			// Called once per animation callback. draw is null when this callback drew nothing.
			frame(now, isSplash, draw) {
				if (!on) return draw ? draw() : true;
				// Collect GPU timings that have become available
				if (ext) {
					while (pending.length && ext.getQueryObjectEXT(pending[0].q, ext.QUERY_RESULT_AVAILABLE_EXT)) {
						const p = pending.shift();
						if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) p.row.gpu = ext.getQueryObjectEXT(p.q, ext.QUERY_RESULT_EXT) / 1e6;
						ext.deleteQueryEXT(p.q);
					}
				}
				const row = { t: now - t0, gap: last ? now - last : 0, drawn: !!draw, cpu: 0, gpu: -1, splash: isSplash, w: canvas.width, h: canvas.height };
				last = now;
				let ok = true;
				if (draw) {
					let query = null;
					if (ext && pending.length < 8) { query = ext.createQueryEXT(); ext.beginQueryEXT(ext.TIME_ELAPSED_EXT, query); }
					const c0 = performance.now();
					ok = draw();
					row.cpu = performance.now() - c0;
					if (query) { ext.endQueryEXT(ext.TIME_ELAPSED_EXT); pending.push({ q: query, row }); }
				}
				if (rows.length < 40000) rows.push(row);
				return ok;
			},
			live() {
				const r = rows.slice(-90).filter((x) => x.drawn && x.gap);
				const avg = r.reduce((s, x) => s + x.gap, 0) / (r.length || 1);
				const worst = rows.slice(-300).reduce((m, x) => Math.max(m, x.gap), 0);
				return `${canvas.width}x${canvas.height} · ${(1000 / (avg || 1)).toFixed(0)} drawn/s\nworst gap, last 300: ${worst.toFixed(0)} ms\nrecorded ${((performance.now() - t0) / 1000).toFixed(0)} s, ${rows.length} callbacks`;
			},
		};
	})();
	{
		const panel = document.getElementById('prof'), toggle = document.getElementById('prof-toggle');
		const text = document.getElementById('prof-text'), live = document.getElementById('prof-live');
		toggle.addEventListener('click', () => {
			const v = !prof.on;
			prof.set(v);
			panel.hidden = !v;
			text.hidden = true;
			toggle.setAttribute('aria-pressed', v);
		});
		document.getElementById('prof-reset').addEventListener('click', () => { prof.reset(); text.hidden = true; });
		document.getElementById('prof-copy').addEventListener('click', () => {
			const log = prof.report();
			// Always show the text too, so it can be selected by hand where copying is blocked.
			text.value = log;
			text.hidden = false;
			const done = (ok) => { live.textContent = ok ? 'Copied. Paste it into the chat.' : 'Copy was blocked here. Select the text below and copy it.'; if (!ok) { text.focus(); text.select(); } };
			try {
				navigator.clipboard.writeText(log).then(() => done(true), () => done(false));
			} catch (e) {
				done(false);
			}
			lastLive = performance.now() + 4000;
		});
		setInterval(() => { if (prof.on && performance.now() > lastLive) live.textContent = prof.live(); }, 500);
	}
	var lastLive = 0;

	// ---------- experimental HDR (WebGPU) ----------
	// A second canvas, drawn with WebGPU in extended range. Shown instead of the WebGL one when on.
	const HDR = MarbleHDR;
	if (HDR && HDR.available()) {
		const seg = document.getElementById('hdr-seg');
		seg.hidden = false;
		const mark = () => seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.hdr) === hdr));
		const setHdr = async (v) => {
			if (v > 1 && !hdrScene) {
				hdrCanvas = document.createElement('canvas');
				hdrCanvas.className = 'beads';
				hdrCanvas.setAttribute('aria-hidden', 'true');
				canvas.after(hdrCanvas);
				try { hdrScene = await HDR.create(hdrCanvas, budget); } catch (e) { console.warn(e); }
				if (!hdrScene) {
					hdrCanvas.remove();
					seg.hidden = true;
					prof.note('HDR not available');
					return;
				}
				prof.note('HDR canvas ready, extended range ' + (hdrScene.extended ? 'accepted' : 'refused') + ', screen reports ' + (matchMedia('(dynamic-range: high)').matches ? 'high' : 'standard') + ' dynamic range');
			}
			hdr = v;
			store.set('hdr2', v > 1 ? '1' : '0');
			canvas.style.display = v > 1 ? 'none' : '';
			if (hdrCanvas) hdrCanvas.style.display = v > 1 ? '' : 'none';
			mark();
			redraw = true;
		};
		seg.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => setHdr(Number(b.dataset.hdr))));
		mark();
		// HDR is the default on screens that report high dynamic range, unless it was switched off here.
		const want = store.get('hdr2') === null ? matchMedia('(dynamic-range: high)').matches : store.get('hdr2') === '1';
		if (want) hdrReady = setHdr(1.6);
	}

	const draw = (elapsed) => {
		const args = [sceneId, theme(), seed + elapsed / 1000, ease(elapsed / INTRO_MS), 0.6 + 0.4 * ease(elapsed / 800)];
		return hdr > 1 && hdrScene ? hdrScene.render(...args, hdr) : scene.render(...args);
	};

	let stopped = false;
	// For checking stills: render the timeline at a given moment.
	if (import.meta.env.DEV) window.__splash = {
		at(ms, id, th) {
			if (id) sceneId = id;
			if (th) { themeChoice = th; applyTheme(); }
			seed = 100;
			stopped = true;
			splash = ms <= SPLASH_MS;
			html.classList.toggle('splash', splash);
			html.classList.add('live');
			draw(ms);
			markScene();
		},
	};

	// Frames are capped at 30 a second throughout, which keeps the pacing even and the GPU load low.
	// If drawn frames arrive noticeably slower than that, render fewer pixels.
	let gapAvg = 33.3, judged = 0;
	function tune(gap) {
		if (gap <= 0 || gap > 250) return; // first frame, or the tab was in the background
		if (++judged <= 3) return; // the first frames include compiling the shader; also the pause after a resize
		gapAvg += (gap - gapAvg) * 0.1;
		if (gapAvg > 40 && budget > MIN_PIXELS) {
			budget = Math.max(budget * Math.max(Math.min((33.3 / gapAvg) * 0.95, 0.9), 0.6), MIN_PIXELS);
			scene.setBudget(budget);
			if (hdrScene) hdrScene.setBudget(budget);
			store.set('pixels', String(Math.round(budget)));
			prof.note('resolution lowered to ' + canvas.width + 'x' + canvas.height);
			gapAvg = 33.3;
			judged = -10;
			redraw = true;
		}
	}

	let warm = 0, warmTries = 0, lastWarm = 0;
	const frame = (now) => {
		if (stopped) return;
		requestAnimationFrame(frame);
		// Warm-up: the first few frames make the GPU compile the shader, which can stall for a
		// moment. Draw them while the canvas is still invisible, and only start the splash clock
		// once a frame has come back promptly, so the animation never begins mid-stall.
		if (warm < 2) {
			const quick = lastWarm && now - lastWarm < 80;
			lastWarm = now;
			warm = quick ? warm + 1 : 0;
			if (++warmTries > 40) warm = 2; // give up waiting on a very slow device
			draw(0);
			if (warm < 2) return;
			prof.note('warmed up after ' + warmTries + ' frames');
			return;
		}
		if (!start) start = now;
		const elapsed = now - start;
		if (splash && elapsed > SPLASH_MS) { endSplash(); prof.note('splash ends'); }
		if (still && !redraw) return;

		// Hard cap: 30 frames a second, in the splash and after it.
		const gap = now - lastDraw;
		if (gap < 30 && !redraw) { prof.frame(now, splash, null); return; }
		if (lastDraw) tune(gap);
		if (!lastDraw) html.classList.add('live');
		lastDraw = now;
		redraw = false;

		if (!prof.frame(now, splash, () => draw(still ? INTRO_MS : elapsed))) endSplash();
	};
	if (still) {
		draw(INTRO_MS);
		html.classList.add('live');
		endSplash();
	}
	// If HDR is the starting choice, wait for its canvas before the first frame, so the splash
	// does not begin on one renderer and switch to the other part-way. Give up after 1.5 s.
	if (hdrReady) Promise.race([hdrReady, new Promise((r) => setTimeout(r, 1500))]).then(() => requestAnimationFrame(frame));
	else requestAnimationFrame(frame);
}

main();
