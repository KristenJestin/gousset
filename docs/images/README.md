# Screenshots

Pictures of Gousset on invented data (`packages/fixture`), drawn by
`tools/readme-captures/run.sh`: the demonstration user on 27 November 2026, in dark mode. The
English ones illustrate the README; each has its French twin in [`fr/`](fr/), drawn by a
demonstration user made in French (its interface and its categories).

| Picture       | What it shows                                                                    | French                                     |
| ------------- | -------------------------------------------------------------------------------- | ------------------------------------------ |
| `month.png`   | The month: its four totals, its categories against their benchmarks              | [`fr/month.png`](fr/month.png)             |
| `import.png`  | An import's result: two new lines, the rest already known                        | [`fr/import.png`](fr/import.png)           |
| `review.png`  | The review: a grocer's payment open, its merchant's default category proposed    | [`fr/review.png`](fr/review.png)           |
| `expense.png` | One expense paid on two accounts, counted once                                   | [`fr/expense.png`](fr/expense.png)         |
| `investments.png` | A PEA: its value, what was put in, the gain, its positions                   | [`fr/investments.png`](fr/investments.png) |
| `agent.png`   | A review by an AI agent over MCP: each call and the server's own answer, cut to its first lines | [`fr/agent.png`](fr/agent.png) |

In `agent.png`, the calls are a real MCP client's and the answers the server's text as the client
read it; the handles (the database's ids, drawn anew on every run) are blanked so that two runs
draw the same pixels. The MCP tools answer in English: the French picture's labels are French, its
answers the server's English with the user's French category names.
