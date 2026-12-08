# Evidence 001: owner's current user-level permission rules (profile source)

Captured 2026-12-08 by the coordinator from the `permissions` block of the owner's Windows user settings (read-only;
no other keys printed or recorded). Per Q/A 003 (U-1, U-2) the shipped profile is this model "as it is", minus the
personal and machine-specific entries listed at the end, which stay in the owner's own settings.

## allow (shipped)

```
Bash
PowerShell
Read
Edit
Write
NotebookEdit
Glob
Grep
WebFetch
WebSearch
Skill
mcp__claude-in-chrome
Agent
SendMessage
ToolSearch
TaskStop
Monitor
ListMcpResourcesTool
ReadMcpResourceTool
ReadMcpResourceDirTool
mcp__claude-vscode__getDiagnostics
```

## deny (shipped)

```
Bash(ssh)
Bash(ssh *)
PowerShell(ssh)
PowerShell(ssh *)
Bash(scp)
Bash(scp *)
PowerShell(scp)
PowerShell(scp *)
Bash(sftp)
Bash(sftp *)
PowerShell(sftp)
PowerShell(sftp *)
Bash(rsync)
Bash(rsync *)
PowerShell(rsync)
PowerShell(rsync *)
Bash(git reset --hard*)
Bash(git * reset --hard*)
PowerShell(git reset --hard*)
PowerShell(git * reset --hard*)
Bash(git clean -*f*)
Bash(git * clean -*f*)
PowerShell(git clean -*f*)
PowerShell(git * clean -*f*)
Bash(git push -f*)
Bash(git push * -f*)
Bash(git push *--force*)
Bash(git push * +*)
Bash(git push *--delete*)
Bash(git push * -d *)
Bash(git push * :*)
Bash(git push *--mirror*)
Bash(git push *--prune*)
Bash(git * push *--force*)
Bash(git * push * -f*)
PowerShell(git push -f*)
PowerShell(git push * -f*)
PowerShell(git push *--force*)
PowerShell(git push * +*)
PowerShell(git push *--delete*)
PowerShell(git push * -d *)
PowerShell(git push * :*)
PowerShell(git push *--mirror*)
PowerShell(git push *--prune*)
PowerShell(git * push *--force*)
PowerShell(git * push * -f*)
Bash(git reflog expire*)
Bash(git reflog delete*)
Bash(git filter-branch*)
Bash(git filter-repo*)
Bash(git gc --prune=now*)
PowerShell(git reflog expire*)
PowerShell(git reflog delete*)
PowerShell(git filter-branch*)
PowerShell(git filter-repo*)
PowerShell(git gc --prune=now*)
Bash(rm -rf /)
Bash(rm -rf / *)
Bash(rm -rf ~)
Bash(rm -rf ~/)
Bash(rm -rf ~ *)
Bash(rm -rf $HOME*)
Bash(rm -rf /c)
Bash(rm -rf /c/)
Bash(rm -rf C:)
Bash(rm -rf C:/)
Bash(rm -rf .)
Bash(rm -rf ..)
Bash(rm -rf --no-preserve-root*)
PowerShell(Remove-Item C:\ *)
PowerShell(Remove-Item C:/ *)
PowerShell(Remove-Item ~ *)
PowerShell(Remove-Item $HOME *)
PowerShell(Remove-Item $env:USERPROFILE *)
Bash(mkfs*)
Bash(dd *of=*)
Bash(shred *)
Bash(format *)
Bash(diskpart*)
Bash(cipher /w*)
PowerShell(format *)
PowerShell(diskpart*)
PowerShell(cipher /w*)
PowerShell(Format-Volume*)
PowerShell(Clear-Disk*)
PowerShell(Initialize-Disk*)
PowerShell(Remove-Partition*)
Bash(npm publish*)
PowerShell(npm publish*)
Bash(npm unpublish*)
PowerShell(npm unpublish*)
Bash(gh repo delete*)
PowerShell(gh repo delete*)
```

(In the JSON file the PowerShell rule `Remove-Item C:\ *` is written with an escaped backslash: `"PowerShell(Remove-Item C:\\ *)"`.)

## ask (shipped)

```
Bash(rm -r*)
Bash(rm -fr*)
Bash(rm -R*)
Bash(rm * -r*)
Bash(rmdir /s*)
PowerShell(Remove-Item *-Recurse*)
PowerShell(rm *-r*)
PowerShell(rmdir /s*)
Bash(git checkout -- *)
Bash(git checkout .)
Bash(git checkout -f*)
Bash(git restore *)
Bash(git switch -f*)
Bash(git switch --discard-changes*)
Bash(git stash drop*)
Bash(git stash clear*)
Bash(git branch -D *)
Bash(git worktree remove --force*)
PowerShell(git checkout -- *)
PowerShell(git checkout .)
PowerShell(git checkout -f*)
PowerShell(git restore *)
PowerShell(git switch -f*)
PowerShell(git switch --discard-changes*)
PowerShell(git stash drop*)
PowerShell(git stash clear*)
PowerShell(git branch -D *)
PowerShell(git worktree remove --force*)
Bash(gh release delete*)
Bash(gh issue delete*)
Bash(gh api *-X DELETE*)
Bash(gh api *--method DELETE*)
PowerShell(gh release delete*)
PowerShell(gh issue delete*)
PowerShell(gh api *-X DELETE*)
PowerShell(gh api *--method DELETE*)
Bash(reg delete*)
PowerShell(reg delete*)
PowerShell(Remove-ItemProperty*)
```

## Excluded (personal or machine-specific; stay in the owner's settings)

- Six home-relative `Read(~/...)` allows for local editor, temp, audit and binary folders.
- `permissions.additionalDirectories` (one absolute local path).
