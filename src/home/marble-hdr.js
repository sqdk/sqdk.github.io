// Experimental HDR version of the splash backdrop, on WebGPU. Same scene and shading as marble.js,
// ported to WGSL. The canvas is configured for extended range, so on an HDR screen the lit marble
// can be brighter than the page's white. Colours come from marble.js.

import { PALETTES, SCENES } from './marble.js';

const WGSL = `
struct U { v: array<vec4f, 19> }
@group(0) @binding(0) var<uniform> u: U;

const REACH = 44.0;
const BOUNCE_REACH = 10.0;
const KEY_DIR = vec3f(-0.44, 0.78, 0.34);

fn rot() -> mat3x3f { return mat3x3f(u.v[13].xyz, u.v[14].xyz, u.v[15].xyz); }
fn cam() -> mat3x3f { return mat3x3f(u.v[16].xyz, u.v[17].xyz, u.v[18].xyz); }

fn field(p: vec3f) -> f32 {
  let q = rot() * p * u.v[1].y + u.v[3].xyz;
  return dot(sin(q), cos(q.zxy)) - u.v[1].z;
}
fn fieldGrad(p: vec3f) -> vec3f {
  let q = rot() * p * u.v[1].y + u.v[3].xyz;
  let s = sin(q); let c = cos(q);
  let g = vec3f(c.x * c.z - s.y * s.x, c.y * c.x - s.z * s.y, c.z * c.y - s.x * s.z);
  return g * rot();
}

struct Hit { ok: bool, t: f32, n: vec3f, cell: vec3f, cut: f32 }

fn trace(ro: vec3f, rd: vec3f, reach: f32) -> Hit {
  let S = u.v[0].w;
  let K = u.v[1].y;
  let R = 0.5 * S * u.v[1].x;
  let margin = K * S * 1.1;
  let sg = sign(rd);
  let inv = 1.0 / rd;
  let tD = abs(S * inv);
  var cell = floor(ro / S);
  var tM = ((cell + step(vec3f(0.0), rd)) * S - ro) * inv;
  var t = 0.0;
  var h: Hit;
  h.ok = false;
  for (var i = 0; i < 80; i++) {
    if (t > reach) { break; }
    let c = (cell + 0.5) * S;
    let g = field(c);
    if (g > -margin) {
      let oc = ro - c;
      let b = dot(oc, rd);
      let disc = b * b - dot(oc, oc) + R * R;
      if (disc > 0.0) {
        let sq = sqrt(disc);
        let t0 = max(-b - sq, 0.0);
        let t1 = -b + sq;
        if (t1 > t0) {
          let g0 = field(ro + rd * t0);
          if (g0 > 0.0) {
            h.ok = true; h.t = t0; h.n = normalize(ro + rd * t0 - c); h.cell = cell; h.cut = 0.0;
            return h;
          }
          var ta = t0; var ga = g0; var tb = t0; var gb = g0;
          for (var j = 0; j < 6; j++) {
            tb = min(ta + max(-ga / (K * 1.6), S * 0.03), t1);
            gb = field(ro + rd * tb);
            if (gb > 0.0 || tb >= t1) { break; }
            ta = tb; ga = gb;
          }
          if (gb > 0.0) {
            h.ok = true; h.t = mix(ta, tb, ga / (ga - gb));
            h.n = -normalize(fieldGrad(ro + rd * h.t)); h.cell = cell; h.cut = 1.0;
            return h;
          }
        }
      }
    }
    if (tM.x < tM.y && tM.x < tM.z) { t = tM.x; tM.x += tD.x; cell.x += sg.x; }
    else if (tM.y < tM.z) { t = tM.y; tM.y += tD.y; cell.y += sg.y; }
    else { t = tM.z; tM.z += tD.z; cell.z += sg.z; }
  }
  h.t = t;
  return h;
}

// The light in the room. hdr > 1 lets the bright parts go past the page's white.
fn env(d: vec3f) -> vec3f {
  let hdr = u.v[2].y;
  let up = d.y * 0.5 + 0.5;
  var col = mix(u.v[10].xyz, u.v[9].xyz, smoothstep(0.0, 0.5, up));
  col = mix(col, u.v[8].xyz * hdr, smoothstep(0.45, 1.0, up));
  let key = max(dot(d, KEY_DIR), 0.0);
  return col + u.v[11].xyz * hdr * (pow(key, 6.0) * 0.5 + pow(key, 48.0) * 1.2 * hdr);
}

fn hash13(p0: vec3f) -> f32 {
  var p = fract(p0 * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

fn stone(cell: vec3f) -> vec3f {
  let time = u.v[0].z;
  let p = (cell + 0.5) * u.v[0].w * 0.2;
  let m = sin(p.x * 1.3 + p.z * 0.7 + time * 0.02) * sin(p.y * 1.5 - p.x * 0.6 - time * 0.015)
        + 0.6 * sin(p.x * 0.9 + p.y * 1.1 - p.z * 1.4 + time * 0.017);
  var col = mix(u.v[5].xyz, u.v[6].xyz, smoothstep(-0.5, 0.9, m));
  col = mix(col, u.v[7].xyz, smoothstep(0.7, 1.5, m));
  return col * (0.95 + 0.07 * hash13(cell));
}

fn shade(base: vec3f, n: vec3f, refl: vec3f, fres: f32, cut: f32) -> vec3f {
  let gloss = u.v[1].w; let sss = u.v[2].x; let hdr = u.v[2].y;
  let glow = u.v[12].xyz; let keyCol = u.v[11].xyz * hdr;
  let ndl = dot(n, KEY_DIR);
  let wrap = 0.45 * sss;
  let lit = max((ndl + wrap) / (1.0 + wrap), 0.0);
  var amb = mix(u.v[10].xyz, u.v[8].xyz * mix(1.0, hdr, 0.5), smoothstep(-0.6, 1.0, n.y)) * 0.7;
  amb = mix(amb, amb * 0.8 + glow * 0.08, sss);
  var diffuse = base * (amb + keyCol * lit * 0.62);
  let band = exp(-ndl * ndl * 9.0);
  let through = (1.0 - cut) * exp(-max(-ndl, 0.0) * 5.0) * step(ndl, 0.0);
  diffuse += glow * keyCol * sss * (0.13 * band + 0.26 * through);
  let polish = gloss * mix(1.0, 0.6, cut);
  return mix(diffuse, refl * mix(vec3f(1.0), base, 0.6), polish * mix(0.45, 1.0, fres));
}

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let res = u.v[0].xy;
  let S = u.v[0].w;
  let frag = vec2f(pos.x, res.y - pos.y);
  let uv = (frag * 2.0 - res) / min(res.y, res.x * 1.6);
  let ro = vec3f(0.37, 0.41, 0.29) * S;
  var rd = cam() * normalize(vec3f(uv, -1.25));
  rd += step(abs(rd), vec3f(1e-4)) * 1e-4;
  let voidCol = u.v[4].xyz;
  var col = voidCol;
  let h = trace(ro, rd, REACH * S);
  if (h.ok) {
    let p = ro + rd * h.t;
    let base = stone(h.cell);
    var r = reflect(rd, h.n);
    r += step(abs(r), vec3f(1e-4)) * 1e-4;
    let fres = pow(1.0 - max(dot(-rd, h.n), 0.0), 4.0);
    var refl: vec3f;
    let h2 = trace(p + h.n * S * 0.02, r, BOUNCE_REACH * S);
    if (h2.ok) {
      refl = shade(stone(h2.cell), h2.n, env(reflect(r, h2.n)), 0.0, h2.cut);
      refl *= exp(-h2.t / (S * 6.0)) * 0.75 + 0.25;
    } else {
      refl = env(r);
    }
    col = shade(base, h.n, refl, fres, h.cut);
    col = mix(col, voidCol, smoothstep(0.3, 1.0, h.t / (S * REACH)));
  }
  return vec4f(pow(max(col, vec3f(0.0)), vec3f(0.4545)), 1.0);
}
`;

function rotationYXZ(yaw, pitch, roll) {
	const cy = Math.cos(yaw), sy = Math.sin(yaw);
	const cp = Math.cos(pitch), sp = Math.sin(pitch);
	const cr = Math.cos(roll), sr = Math.sin(roll);
	return [
		cy * cr + sy * sp * sr, cp * sr, -sy * cr + cy * sp * sr,
		-cy * sr + sy * sp * cr, cp * cr, sy * sr + cy * sp * cr,
		sy * cp, -sp, cy * cp,
	];
}

const available = () => !!navigator.gpu;

async function create(canvas, initialMaxPixels) {
	if (!navigator.gpu) return null;
	const adapter = await navigator.gpu.requestAdapter();
	if (!adapter) return null;
	const device = await adapter.requestDevice();
	device.addEventListener('uncapturederror', (e) => console.warn('WebGPU: ' + e.error.message));
	const ctx = canvas.getContext('webgpu');
	if (!ctx) return null;
	const format = 'rgba16float';
	ctx.configure({ device, format, alphaMode: 'opaque', colorSpace: 'srgb', toneMapping: { mode: 'extended' } });
	// Did the browser accept extended range, or quietly fall back to standard?
	const extended = !ctx.getConfiguration || (ctx.getConfiguration().toneMapping || {}).mode === 'extended';

	const module = device.createShaderModule({ code: WGSL });
	const info = await module.getCompilationInfo();
	const errors = info.messages.filter((m) => m.type === 'error');
	if (errors.length) {
		console.warn('HDR shader:', errors.map((m) => `${m.lineNum}: ${m.message}`).join('\n'));
		return null;
	}
	// Async, so compiling the shader does not block the page while the splash is about to start
	const pipeline = await device.createRenderPipelineAsync({
		layout: 'auto',
		vertex: { module, entryPoint: 'vs' },
		fragment: { module, entryPoint: 'fs', targets: [{ format }] },
		primitive: { topology: 'triangle-list' },
	});
	const data = new Float32Array(19 * 4);
	const ubuf = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
	const bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ubuf } }] });

	let maxPixels = initialMaxPixels;
	const resize = () => {
		const cssW = canvas.clientWidth || window.innerWidth;
		const cssH = canvas.clientHeight || window.innerHeight;
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const scale = Math.min(dpr, Math.sqrt(maxPixels / (cssW * cssH)));
		const w = Math.max(2, Math.round(cssW * scale));
		const h = Math.max(2, Math.round(cssH * scale));
		if (canvas.width !== w || canvas.height !== h) {
			canvas.width = w;
			canvas.height = h;
		}
	};
	resize();

	const set = (i, a, b = 0, c = 0, d = 0) => { data[i * 4] = a; data[i * 4 + 1] = b; data[i * 4 + 2] = c; data[i * 4 + 3] = d; };
	const set3 = (i, v) => set(i, v[0], v[1], v[2]);
	const setMat = (i, m) => { set(i, m[0], m[1], m[2]); set(i + 1, m[3], m[4], m[5]); set(i + 2, m[6], m[7], m[8]); };

	/** Same arguments as the WebGL scene, plus hdr: how far past page white the light may go (1 = none). */
	const render = (finish, theme, T, k, grow, hdr = 1) => {
		const pal = PALETTES[theme];
		const time = T + 10 * k;
		const q = -Math.PI / 4;
		set(0, canvas.width, canvas.height, time, 0.13);
		set(1, grow, 1.0 + 0.16 * Math.sin(time * 0.21), 0.12 + 0.1 * Math.sin(time * 0.17 + 1.0), SCENES[finish].gloss);
		set(2, SCENES[finish].sss, hdr);
		set(3, q + 0.12 * Math.sin(time * 0.13), q + 0.12 * Math.sin(time * 0.11 + 2.0), q);
		set3(4, pal.void);
		set3(5, pal.stoneA); set3(6, pal.stoneB); set3(7, pal.stoneC);
		set3(8, pal.envTop); set3(9, pal.envMid); set3(10, pal.envLow); set3(11, pal.key);
		set3(12, pal.glow);
		setMat(13, rotationYXZ(0.5 + time * 0.045, 0.35 + 0.2 * Math.sin(time * 0.06), time * 0.03));
		setMat(16, rotationYXZ(0.32 + 0.05 * Math.sin(time * 0.1), -0.22 + 0.04 * Math.sin(time * 0.083), 0.06));
		device.queue.writeBuffer(ubuf, 0, data);
		const enc = device.createCommandEncoder();
		const pass = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
		pass.setPipeline(pipeline);
		pass.setBindGroup(0, bind);
		pass.draw(3);
		pass.end();
		device.queue.submit([enc.finish()]);
		return true;
	};

	return {
		render,
		resize,
		extended,
		setBudget(px) { maxPixels = px; resize(); },
	};
}

export { available, create };
