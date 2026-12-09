# D035: cancelled before the call

The call was never made. The coordinator ran `dispatch-profile` for W-tests before recording D033's result. It
refused with exit 2, `worker.active` ("worker W-tests has an active dispatch; record its result first"). A shell
filter hid that output, so the D035 dispatch was recorded without a successful profile decision. The coordinator
noticed this before calling and made no SendMessage. The same prompt (agents/035-check-runner-s5-package-prompt.md)
goes out as D036, after a successful `dispatch-profile`.
