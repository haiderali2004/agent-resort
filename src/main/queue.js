'use strict';
// Reading the queue. There is only one: the tasks with status "queued" in engine.js, newest first.
// Used by the engine and by its window. Jobs the Instructor gave out are left out: he waits for those himself.

/** The user's waiting and held tasks, next one first. For one agent, or for all. */
const waitingTasks = (tasks, agentId) => tasks.filter((t) => t.status === 'queued' && !t.parentId && (agentId === undefined || t.agentId === agentId)).reverse();

/** 1 for the task that is next. Held tasks are passed over, so they have no number. */
const placeOf = (tasks, task) => (task.hold ? 0 : waitingTasks(tasks, task.agentId).filter((t) => !t.hold).findIndex((t) => t.id === task.id) + 1);

/** Why an agent's waiting tasks are paused. */
const REASONS = ['restart', 'failed', 'stopped', 'next'];

module.exports = { REASONS, waitingTasks, placeOf };
