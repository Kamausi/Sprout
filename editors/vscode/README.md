# Sprout for VS Code

Write [Sprout](https://github.com/kamausi/sprout) with live help. The compiler is inside this extension, so there's nothing else to install.

- Mistakes show as you type, with quick fixes for many of them
- Suggestions for names, fields and modules, and help with a function's arguments
- Point at a name to see its type, contracts and comment
- Go to definition, find every use, and rename across files. A rename that would change what the program does is refused
- **Run This File** and **Prove This File**, at the top right of the editor

Programs run in VS Code's own Node, with typed code as WebAssembly. To make native programs, use `sprout build` from the repository.

To use another copy of Sprout, set `sprout.path` to its `bin/sprout`.
