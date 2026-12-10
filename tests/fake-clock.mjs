// Preloaded into a child Node process (NODE_OPTIONS=--import <this file>): shifts `new Date()` and Date.now() by
// KORDRUN_TEST_CLOCK_OFFSET_DAYS whole days while the clock keeps running, so a runtime command can start a task "on another date".
const offset = Number(process.env.KORDRUN_TEST_CLOCK_OFFSET_DAYS ?? 0) * 86400000;
if (offset !== 0) {
  const RealDate = Date;
  globalThis.Date = class extends RealDate {
    constructor(...args) { if (args.length === 0) super(RealDate.now() + offset); else super(...args); }
    static now() { return RealDate.now() + offset; }
  };
}
