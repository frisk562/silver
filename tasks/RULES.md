# Rules for every builder
Implement exactly one task. Read only the files named in the task. Edit only the files you own. Follow the given interface; if it cannot work, stop and say why.
Write the named test and run only that test. Never run full builds, never touch the Firefox checkout, never push.
Commit your work in your worktree. Report in under 150 words: what works, what does not, test result, branch. No pasted code.
Read only the files your task names, and nothing else in the repo. At most about 25 tool calls: if you run low, commit what works and report.
Commit with: git add -A && git -c user.name=Silver -c user.email=silver@localhost commit -m "Task N: <what>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
