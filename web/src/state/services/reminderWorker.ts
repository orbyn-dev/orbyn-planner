import { GRACE_MS, inQuietHours, type QuietHours } from "../../core/planner/reminderSchedule";
import { changeJob, reconcile, type Delivery, type Job } from "../../data/local/reminderJobs";
import type { Owner } from "./plannerOwner";

export type { Delivery };
export interface Action { epoch?: string; ticket: string; action: "snooze" | "dismiss" | "failed" }
interface Adapter {
  now(): number;
  prefs(): { reminders: boolean; quiet: QuietHours };
  show(ticket: string): Promise<Delivery>;
  cancel(ticket: string): Promise<void>;
  handoff?(key: string): Promise<boolean | "full">;
}

/** One claim at a time. Never hold an IDB transaction across the OS handoff. */
export function reminderWorker(owner: Owner, adapter: Adapter) {
  const { epoch } = owner.binding;
  const active = new Set<string>();
  let initialized = false;
  return {
    tick(input?: Action) {
      return owner.workReminders(async (db, store) => {
        const now = adapter.now();
        const { reminders, quiet } = adapter.prefs();
        const { live, claim } = await db.reminderJobs(jobs => {
          const tasks = new Map(store.getState().tasks.map(task => [task.id, task]));
          if (!initialized) {
            const previous = new Map(jobs);
            jobs.clear();
            for (const task of store.getState().tasks) {
              const job = reconcile(task, previous.get(task.id));
              if (job) jobs.set(job.id, job);
            }
          }
          const live = new Set<string>();
          let claim: { id: string; ticket: string; key: string; previous: Job } | undefined;
          for (const [id, old] of jobs) {
            if (old.state === "claimed") old.state = "uncertain";
            // A queued OS callback can outlive the final delivery write. It
            // proves a handoff for that specific claim without resubmission.
            const confirmed = old.state === "uncertain" && input?.epoch && input.epoch === old.epoch &&
              input.ticket === old.ticket && old.scope === owner.reminderScope;
            if ((old.state === "accepted" || confirmed) && old.ticket) {
              // Only an already queued click carries the original delivery epoch
              // through restart. A new login or database invalidates that proof.
              if (old.scope !== owner.reminderScope || !reminders) {
                jobs.set(id, changeJob(old, now));
              } else if (input?.ticket === old.ticket && (input.epoch ?? epoch) === old.epoch) {
                if (input.action === "failed") old.state = "failed";
                else jobs.set(id, changeJob(old, now, input.action === "snooze" ? 10 : undefined));
              } else if (old.epoch === epoch) live.add(old.ticket);
              continue;
            }
            if (old.state !== "scheduled" && old.state !== "snoozed") continue;
            const job = old.state === "scheduled" ? reconcile(tasks.get(id) ?? null, old) : old;
            if (!job) { jobs.delete(id); continue; }
            jobs.set(id, job);
            if (job.at > now) continue;
            if (now - job.at > GRACE_MS) job.state = "missed";
            else if (!reminders) continue;
            else if (inQuietHours(new Date(job.at), quiet) || inQuietHours(new Date(now), quiet)) job.state = "quiet";
            else if (!claim) {
              const ticket = crypto.randomUUID();
              claim = { id, ticket, key: id + "|" + job.at, previous: { ...job } };
              Object.assign(job, { state: "claimed", ticket, epoch, scope: owner.reminderScope });
            }
          }
          return { live, claim };
        }, { at: now, enabled: reminders });
        initialized = true;
        for (const ticket of active) {
          if (live.has(ticket)) continue;
          // A fresh claim is already durable. Retry stale withdrawals on the
          // next pulse without stranding this unrelated delivery as uncertain.
          try {
            await adapter.cancel(ticket);
            active.delete(ticket);
          } catch { /* Keep the ticket active for another withdrawal attempt. */ }
        }
        if (!claim || owner.signal.aborted) return false;
        const { ticket, key, id } = claim;
        let delivery: Delivery = "uncertain";
        try {
          const ready = adapter.handoff ? await adapter.handoff(key) : true;
          if (ready === "full") {
            // Nothing was handed off. Drain queued actions before trying again.
            await db.reminderJobs(jobs => {
              if (jobs.get(id)?.ticket === ticket) jobs.set(id, claim.previous);
            });
            return false;
          }
          if (ready) {
            if (owner.signal.aborted) return false;
            active.add(ticket);
            delivery = await adapter.show(ticket);
          }
        } catch { /* A lost reply is not proof that the OS never received the notification. */ }
        await db.reminderJobs(jobs => {
          const current = jobs.get(id);
          if (current?.ticket === ticket && current.epoch === epoch) current.state = delivery;
        });
        return true;
      });
    },
  };
}
