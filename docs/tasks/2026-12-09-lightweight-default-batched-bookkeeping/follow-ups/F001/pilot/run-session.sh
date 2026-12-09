#!/usr/bin/env bash
# usage: run-session.sh <label> <worktree> <request-file> <installed|candidate> [candidate-plugin-dir]
set -u
label=$1; wt=$2; req=$3; mode=$4; cand=${5:-}
S=<scratch>
out=$S/$label; mkdir -p $out
args=(-p --output-format stream-json --verbose --permission-mode acceptEdits
  --allowedTools Bash PowerShell Agent Read Write Edit Glob Grep Skill SendMessage ToolSearch TaskStop Monitor
  --disallowedTools "Bash(git push --force:*)" "Bash(git push -f:*)" "Bash(gh pr merge:*)" "Bash(gh pr ready:*)" WebFetch WebSearch)
if [ "$mode" = candidate ]; then args+=(--settings "$S/session-settings.json" --plugin-dir "$cand"); fi

cd "$wt" || exit 2
date -u +%Y-%m-%dT%H:%M:%SZ > $out/started_at
start=$(date +%s)
claude "${args[@]}" < "$req" > $out/stream.jsonl 2> $out/stderr.txt
ec=$?
echo "exit=$ec wall_seconds=$(( $(date +%s)-start ))" > $out/exit.txt
date -u +%Y-%m-%dT%H:%M:%SZ > $out/finished_at
cat $out/exit.txt
