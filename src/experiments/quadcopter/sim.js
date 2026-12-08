// Quadcopter simulation: a 3D rigid body with four rotors, plus the PID loops that fly it.
// No DOM in here, so it can be run and tuned headless.
//
// World frame: x and y horizontal, z up. Body frame: x forward, y left, z up.
// Rotor speeds are fractions of full speed (0..1). Thrust and reaction torque both grow with speed squared.
// Angles handed to and from the outside are in degrees.

export const G = 9.81;
export const DT = 1 / 240;
export const REST_Z = 0.125; // height of the body centre when standing on its skids
export const FIELD = 4.5; // m, half-width of the square field the drone flies over

const MASS = 1.0; // kg
const ARM = 0.2; // m, centre to rotor
const IXX = 0.012; // kg m2, roll and pitch
const IZZ = 0.015; // kg m2, yaw
const HOVER_SPEED = 0.6; // rotor speed that carries the bare drone
const KT = (MASS * G) / (4 * HOVER_SPEED * HOVER_SPEED); // N of thrust per rotor at full speed
const KQ = 0.15; // N m of reaction torque per rotor at full speed
const ROTOR_TAU = 0.05; // s, how quickly a rotor follows its command
const DRAG = 0.25; // N per m/s
const DRAG_TILT = 0.03; // N m per rad/s, roll and pitch
const DRAG_YAW = 0.002; // N m per rad/s: very little resists a quadcopter turning on the spot
const CRASH_SPEED = 2.5; // m/s downward at touchdown
const CRASH_TILT = 60; // degrees at touchdown
const RAD = Math.PI / 180;

const A = ARM / Math.SQRT2;
// X layout. spin: +1 = counter-clockwise seen from above, -1 = clockwise.
// fwd and left say which pair a rotor belongs to: +1 front / left, -1 rear / right.
export const ROTORS = [
	{ name: 'front left', x: A, y: A, spin: -1, fwd: 1, left: 1 },
	{ name: 'front right', x: A, y: -A, spin: 1, fwd: 1, left: -1 },
	{ name: 'rear right', x: -A, y: -A, spin: -1, fwd: -1, left: -1 },
	{ name: 'rear left', x: -A, y: A, spin: 1, fwd: -1, left: 1 },
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** PID controller. Derivative acts on the measurement, lightly filtered. The I term is kept within [iMin, iMax]. */
export class Pid {
	constructor(gains, iMin, iMax) {
		this.gains = gains;
		this.iMin = iMin;
		this.iMax = iMax;
		this.reset();
	}
	reset() {
		this.integral = 0;
		this.rate = 0;
		this.prev = null;
		this.p = this.i = this.d = 0;
	}
	update(setpoint, measured, dt, saturated = 0) {
		const { kp, ki, kd } = this.gains;
		const error = setpoint - measured;
		const raw = this.prev === null ? 0 : (measured - this.prev) / dt;
		this.prev = measured;
		this.rate += (raw - this.rate) * (dt / (dt + 0.015));
		// Anti-windup: stop integrating further into a limit the output is already pinned at.
		if (!(saturated > 0 && error > 0) && !(saturated < 0 && error < 0)) this.integral += error * dt;
		if (ki > 0) this.integral = clamp(this.integral, this.iMin / ki, this.iMax / ki);
		else this.integral = 0;
		this.p = kp * error;
		this.i = ki * this.integral;
		this.d = -kd * this.rate;
		return this.p + this.i + this.d;
	}
}

/**
 * The control loops, in the order they are introduced.
 * height: error in metres -> one speed for all four rotors (fraction of full speed).
 * tilt:   error in degrees -> bias between two rotor pairs (fraction). One set of gains serves both
 *         the front/back and the left/right loop.
 * yaw:    heading error in degrees -> bias between the clockwise and counter-clockwise pairs (fraction).
 * position: error in metres -> the tilt to ask for, in degrees. One set of gains serves both directions.
 */
export const LOOPS = {
	height: { example: { kp: 0.8, ki: 0.8, kd: 0.35 } },
	tilt: { example: { kp: 0.012, ki: 0.03, kd: 0.002 } },
	yaw: { example: { kp: 0.01, ki: 0, kd: 0.004 } },
	position: { example: { kp: 34, ki: 2, kd: 24 } },
};

/** The stages in order. Each one keeps every loop from the stages before it. */
export const STAGE_ORDER = ['height', 'tilt', 'yaw', 'position'];

/** Starting conditions for each stage, easy to hard. Angles in degrees, rates in degrees per second. */
export const SCENARIOS = {
	height: [
		{ id: 'takeoff', name: 'Take off', blurb: 'From the pad up to 1.5 m.', set: { height: 1.5 }, init: { z: REST_Z, rotor: 0 } },
		{ id: 'fall', name: 'Catch a fall', blurb: 'Dropped from 4 m with the rotors stopped. Hold 2 m.', set: { height: 2 }, init: { z: 4, rotor: 0 } },
		{
			id: 'parcel',
			name: 'Heavy parcel',
			blurb: 'Sinking at 2 m/s with a 0.5 kg parcel. Stop at 0.7 m without touching the ground.',
			set: { height: 0.7 },
			init: { z: 2.5, vz: -2, rotor: 0.7, payload: 0.5 },
		},
	],
	tilt: [
		{
			id: 'level',
			name: 'Level out',
			blurb: 'Gliding in, tipped 30° forward and 25° to the left, and still tipping. Bring it level.',
			set: { height: 1.5, pitch: 0, roll: 0 },
			init: { x: -3, y: -2, vx: 1.2, vy: 0.7, z: 1.5, rotor: 0.6, pitch: 30, roll: -25, rates: [-60, 45, 0] },
		},
		{
			id: 'tumble',
			name: 'Tumble',
			blurb: 'Tossed in at the back of the field, tipped over 45° and rolling. Catch it and bring it level.',
			set: { height: 3, pitch: 0, roll: 0 },
			init: { x: -0.5, y: 2, z: 3, rotor: 0.6, pitch: -30, roll: 35, rates: [220, -160, 0] },
		},
		{
			id: 'lopsided',
			name: 'Lopsided parcel',
			blurb: 'A 0.4 kg parcel hangs well off-centre. Hold level anyway.',
			set: { height: 1.5, pitch: 0, roll: 0 },
			init: { z: 1.5, rotor: 0.7, pitch: 10, roll: -10, payload: 0.4, payloadAt: [0.11, -0.09] },
		},
	],
	yaw: [
		{ id: 'quarter', name: 'Quarter turn', blurb: 'Hovering level. Turn 90° to the left.', set: { height: 1.5, pitch: 0, roll: 0, heading: 90 }, init: { z: 1.5, rotor: 0.6 } },
		{
			id: 'spin',
			name: 'Stop a spin',
			blurb: 'Tipped and spinning at 300° a second. Stop it with the nose back at 0°.',
			set: { height: 2, pitch: 0, roll: 0, heading: 0 },
			init: { z: 2, rotor: 0.6, pitch: 15, roll: -12, rates: [0, 0, 300] },
		},
		{
			id: 'lopsided',
			name: 'Lopsided about-turn',
			blurb: 'Carrying the off-centre parcel that made it spin. Turn to face the other way and stay there.',
			set: { height: 1.5, pitch: 0, roll: 0, heading: 180 },
			init: { z: 1.5, rotor: 0.7, payload: 0.4, payloadAt: [0.11, -0.09] },
		},
	],
	position: [
		{ id: 'hop', name: 'Two tiles over', blurb: 'Hovering over the pad. Move two tiles along and stop.', set: { height: 1.5, heading: 0, x: 2, y: 0 }, init: { z: 1.5, rotor: 0.6 } },
		{
			id: 'cross',
			name: 'Across the field',
			blurb: 'Parked in the near corner. Take off and fly to the far side, 2.5 m up.',
			set: { height: 2.5, heading: 0, x: 3, y: 3 },
			init: { x: -3, y: -3, z: REST_Z, rotor: 0 },
		},
		{
			id: 'wind',
			name: 'Crosswind delivery',
			blurb: 'A steady crosswind, and the off-centre parcel. Deliver it to the other corner.',
			set: { height: 1.5, heading: 0, x: 3, y: -2.5 },
			init: { x: -3, y: 2, z: 1.5, rotor: 0.71, payload: 0.4, payloadAt: [0.11, -0.09], wind: [-3, 4] },
		},
	],
};

const MAX_TILT = 25; // degrees: the most the position loop may ask for
const wrap = (deg) => ((((deg + 180) % 360) + 360) % 360) - 180;

const BAND = { height: 0.05, tilt: 1, yaw: 2, position: 0.1 }; // how close counts as "on the set point": metres or degrees

/** Attitude as a quaternion [w, x, y, z]: heading, then forward tilt, then right tilt. */
export function attitude(headingDeg, pitchDeg, rollDeg) {
	const h = (headingDeg * RAD) / 2, p = (pitchDeg * RAD) / 2, r = (rollDeg * RAD) / 2;
	const mul = (a, b) => [
		a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
		a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
		a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
		a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
	];
	return mul(mul([Math.cos(h), 0, 0, Math.sin(h)], [Math.cos(p), 0, Math.sin(p), 0]), [Math.cos(r), Math.sin(r), 0, 0]);
}

export class Sim {
	constructor() {
		this.gains = Object.fromEntries(Object.keys(LOOPS).map((k) => [k, { ...LOOPS[k].example }]));
		this.pid = {
			height: new Pid(this.gains.height, 0, 1),
			pitch: new Pid(this.gains.tilt, -0.3, 0.3),
			roll: new Pid(this.gains.tilt, -0.3, 0.3),
			yaw: new Pid(this.gains.yaw, -0.2, 0.2),
			x: new Pid(this.gains.position, -12, 12),
			y: new Pid(this.gains.position, -12, 12),
		};
		this.set = { height: 1.5, pitch: 0, roll: 0, heading: 0, x: 0, y: 0 };
		this.start('height', SCENARIOS.height[0]);
	}

	/** Reset to a scenario's starting state. Gains are kept; controller memory is cleared. */
	start(stage, scenario) {
		const s = scenario.init;
		this.stage = stage;
		this.level = STAGE_ORDER.indexOf(stage); // how many loops beyond height are flying
		this.scenario = scenario;
		this.t = 0;
		this.pos = [s.x || 0, s.y || 0, s.z];
		this.vel = [s.vx || 0, s.vy || 0, s.vz || 0];
		const rates = s.rates || [0, 0, 0]; // roll, pitch, yaw
		this.omega = rates.map((r) => r * RAD); // body frame, rad/s
		if (stage === 'height') {
			// Nothing is ever perfectly level: start with a lean of well under a degree, in a random direction.
			const lean = (0.35 + Math.random() * 0.25) * RAD;
			const dir = Math.random() * Math.PI * 2;
			const h = Math.sin(lean / 2);
			this.q = [Math.cos(lean / 2), Math.cos(dir) * h, Math.sin(dir) * h, 0];
		} else {
			this.q = attitude(s.heading || 0, s.pitch || 0, s.roll || 0);
		}
		this.rotor = ROTORS.map(() => s.rotor);
		this.cmd = ROTORS.map(() => s.rotor);
		this.throttle = s.rotor;
		this.bias = { pitch: 0, roll: 0, yaw: 0 };
		this.wind = s.wind || [0, 0];
		this.leanMaxed = false;
		this.payload = s.payload || 0;
		this.payloadAt = s.payloadAt || [0, 0];
		// Where the centre of mass sits relative to the centre of the four rotors: only an off-centre load moves it
		const m = MASS + this.payload;
		this.com = [0, 1].map((k) => (this.payloadAt[k] * this.payload) / m);
		this.crashed = false;
		this.offField = false;
		this.touched = false;
		for (const k in this.pid) this.pid[k].reset();
		// Start the integrator where the rotors already are, so a drone that begins in flight isn't dropped.
		if (this.gains.height.ki > 0) this.pid.height.integral = s.rotor / this.gains.height.ki;
		// Past the tilt stage, the tilt loops have had time to lean against an off-centre load.
		if (this.level >= 2 && this.gains.tilt.ki > 0) {
			this.pid.pitch.integral = -this.com[0] / (2 * A) / this.gains.tilt.ki;
			this.pid.roll.integral = this.com[1] / (2 * A) / this.gains.tilt.ki;
		}
		Object.assign(this.set, { pitch: 0, roll: 0, heading: 0, x: this.pos[0], y: this.pos[1] }, scenario.set);
		this.turns = 0; // heading without the jump at +-180, so the yaw loop sees a continuous angle
		this.heading = null;
		this.measure();
		this.beginRun();
	}

	setSetpoint(key, value) {
		this.set[key] = value;
		this.beginRun();
	}

	/** Read the angles a flight controller would get from its sensors. */
	measure() {
		const [w, x, y, z] = this.q;
		this.pitch = Math.asin(clamp(2 * (w * y - x * z), -1, 1)) / RAD; // forward tilt, nose down positive
		this.roll = Math.asin(clamp(2 * (y * z + w * x), -1, 1)) / RAD; // tilt to the right positive
		const heading = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) / RAD; // counter-clockwise from +x
		this.turns = this.heading === null ? heading : this.turns + wrap(heading - this.heading);
		this.heading = heading;
	}

	/** Error of the stage being tuned, as a vector in its own units. */
	error() {
		const { set, pos } = this;
		if (this.stage === 'height') return [set.height - pos[2]];
		if (this.stage === 'tilt') return [set.pitch - this.pitch, set.roll - this.roll];
		if (this.stage === 'yaw') return [wrap(set.heading - this.heading)];
		return [set.x - pos[0], set.y - pos[1], set.height - pos[2]];
	}

	/** Start a fresh measurement of how well a step is handled. */
	beginRun() {
		this.run = { t0: this.t, e0: this.error(), overshoot: 0, inBandSince: null, settled: null };
	}

	step(dt = DT) {
		this.t += dt;
		const { pos, vel, q, omega, rotor, pid, set } = this;

		// --- Control ---
		this.measure();
		if (this.crashed) {
			this.throttle = 0;
			this.bias.pitch = this.bias.roll = this.bias.yaw = 0;
		} else {
			if (this.level >= 3) {
				// Position: how far off in x and y decides which way to lean, and how much.
				// The lean is worked out over the ground, then turned to match where the nose points.
				const maxed = this.leanMaxed;
				let ux = pid.x.update(set.x, pos[0], dt, maxed ? Math.sign(pid.x.p) : 0);
				let uy = pid.y.update(set.y, pos[1], dt, maxed ? Math.sign(pid.y.p) : 0);
				const size = Math.hypot(ux, uy);
				this.leanMaxed = size > MAX_TILT;
				if (size > MAX_TILT) {
					ux *= MAX_TILT / size;
					uy *= MAX_TILT / size;
				}
				const c = Math.cos(this.heading * RAD), sn = Math.sin(this.heading * RAD);
				set.pitch = c * ux + sn * uy;
				set.roll = sn * ux - c * uy;
			}
			// Height: one speed for all four rotors
			const pinned = this.throttle >= 1 ? 1 : this.throttle <= 0 ? -1 : 0;
			this.throttle = clamp(pid.height.update(set.height, pos[2], dt, pinned), 0, 1);
			if (this.level >= 1) {
				// Tilt: a positive pitch bias speeds up the rear pair, a positive roll bias the left pair
				this.bias.pitch = clamp(pid.pitch.update(set.pitch, this.pitch, dt), -0.5, 0.5);
				this.bias.roll = clamp(pid.roll.update(set.roll, this.roll, dt), -0.5, 0.5);
			}
			if (this.level >= 2) {
				// Rotation: a positive bias speeds up the clockwise pair, which turns the body counter-clockwise
				const target = this.turns + wrap(set.heading - this.heading);
				const pinnedYaw = Math.abs(this.bias.yaw) >= 0.3 ? Math.sign(this.bias.yaw) : 0;
				this.bias.yaw = clamp(pid.yaw.update(target, this.turns, dt, pinnedYaw), -0.3, 0.3);
			}
		}
		for (let i = 0; i < 4; i++) {
			const r = ROTORS[i];
			this.cmd[i] = clamp(this.throttle * (1 - this.bias.pitch * r.fwd + this.bias.roll * r.left - this.bias.yaw * r.spin), 0, 1);
			rotor[i] += (this.cmd[i] - rotor[i]) * (dt / (ROTOR_TAU + dt));
		}

		// --- Forces and torques, body frame, taken about the centre of mass ---
		let thrust = 0, tx = 0, ty = 0, tz = 0;
		for (let i = 0; i < 4; i++) {
			const w2 = rotor[i] * rotor[i];
			const f = KT * w2;
			thrust += f;
			tx += (ROTORS[i].y - this.com[1]) * f;
			ty -= (ROTORS[i].x - this.com[0]) * f;
			tz -= ROTORS[i].spin * KQ * w2;
		}
		tx -= DRAG_TILT * omega[0];
		ty -= DRAG_TILT * omega[1];
		tz -= DRAG_YAW * omega[2];

		// Euler's equations for a body with Ixx = Iyy
		const ox = omega[0], oy = omega[1], oz = omega[2];
		omega[0] += ((tx - (IZZ - IXX) * oy * oz) / IXX) * dt;
		omega[1] += ((ty - (IXX - IZZ) * oz * ox) / IXX) * dt;
		omega[2] += (tz / IZZ) * dt;

		// Orientation: q' = 0.5 * q * (0, omega)
		const [w, x, y, z] = q;
		q[0] += 0.5 * (-x * omega[0] - y * omega[1] - z * omega[2]) * dt;
		q[1] += 0.5 * (w * omega[0] + y * omega[2] - z * omega[1]) * dt;
		q[2] += 0.5 * (w * omega[1] + z * omega[0] - x * omega[2]) * dt;
		q[3] += 0.5 * (w * omega[2] + x * omega[1] - y * omega[0]) * dt;
		const n = Math.hypot(q[0], q[1], q[2], q[3]);
		q[0] /= n; q[1] /= n; q[2] /= n; q[3] /= n;

		// Thrust acts along the body's up axis
		const ux = 2 * (q[1] * q[3] + q[0] * q[2]);
		const uy = 2 * (q[2] * q[3] - q[0] * q[1]);
		const uz = 1 - 2 * (q[1] * q[1] + q[2] * q[2]);
		const m = MASS + this.payload;
		vel[0] += ((thrust * ux + DRAG * (this.wind[0] - vel[0])) / m) * dt;
		vel[1] += ((thrust * uy + DRAG * (this.wind[1] - vel[1])) / m) * dt;
		vel[2] += ((thrust * uz - DRAG * vel[2]) / m - G) * dt;
		pos[0] += vel[0] * dt;
		pos[1] += vel[1] * dt;
		pos[2] += vel[2] * dt;

		// --- Ground ---
		if (pos[2] <= REST_Z) {
			const tilt = Math.acos(clamp(uz, -1, 1)) / RAD;
			if (-vel[2] > CRASH_SPEED || tilt > CRASH_TILT) this.crashed = true;
			if (this.t > 0.05 && this.scenario.init.z > REST_Z) this.touched = true;
			pos[2] = REST_Z;
			if (vel[2] < 0) vel[2] = 0;
			vel[0] *= 0.9;
			vel[1] *= 0.9;
			omega[0] *= 0.9; omega[1] *= 0.9; omega[2] *= 0.9;
		}
		if (Math.abs(pos[0]) > FIELD + 0.4 || Math.abs(pos[1]) > FIELD + 0.4 || pos[2] > 9) this.offField = true;

		// --- How well is this step being handled? ---
		this.measure();
		const r = this.run;
		const e = this.error();
		const size = Math.hypot(...e), size0 = Math.hypot(...r.e0);
		if (size0 > 1e-6) {
			// How far past the set point, measured along the direction it was approached from
			const past = -e.reduce((sum, v, i) => sum + v * r.e0[i], 0) / size0;
			if (past > r.overshoot) r.overshoot = past;
		}
		if (size <= BAND[this.stage]) {
			if (r.inBandSince === null) r.inBandSince = this.t;
			if (r.settled === null && this.t - r.inBandSince >= 1) r.settled = r.inBandSince - r.t0;
		} else {
			r.inBandSince = null;
			r.settled = null;
		}
	}
}
