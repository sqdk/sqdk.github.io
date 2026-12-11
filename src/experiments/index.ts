/**
 * Registry of experiments. To add one: create `src/pages/experiments/<slug>.astro`
 * and add an entry here (newest first). The index page lists them in this order.
 */
export interface Experiment {
	slug: string;
	title: string;
	summary: string;
}

export const experiments: Experiment[] = [
	{
		slug: 'ray-tracing-fun',
		title: 'Ray tracing fun',
		summary: 'Small pieces traced with light and shadow on the GPU: a clock whose hands glow, and shapes lit by a dark drifter.',
	},
	{
		slug: 'quadcopter-pid',
		title: 'Stabilizing a quadcopter with PID',
		summary: "Build a quadcopter's flight controller one PID loop at a time, and tune each loop yourself.",
	},
];
