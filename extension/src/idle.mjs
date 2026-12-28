export class IdleLock {
  constructor(
    lock,
    ms,
    {
      now = () => Date.now(),
      schedule = (fn, delay) => setTimeout(fn, delay),
      cancel = (id) => clearTimeout(id),
    } = {},
  ) {
    Object.assign(this, { lock, ms, now, schedule, cancel });
  }
  touch() {
    this.cancel(this.timer);
    this.deadline = this.now() + this.ms;
    this.timer = this.schedule(() => this.lock(), this.ms);
  }
  stop() {
    this.cancel(this.timer);
    this.deadline = 0;
  }
}
