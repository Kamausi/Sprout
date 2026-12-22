# Sprout in your editor

`sprout lsp` is a language server: a program your editor talks to while you type. It's part of
Sprout and needs only Node. Any editor that speaks the Language Server Protocol can use it.

**What it does**

- Shows mistakes as you type, and still finds the others when part of the file can't be read yet
- Suggests names, fields, enum cases and what a module offers
- Shows a name's type, contracts and comment when you point at it
- Shows the types the compiler worked out, next to the names
- Goes to where something is defined, including inside the library, and finds every use of it
- Renames across files. If a new name would change what the program does, it refuses and says why
- Offers quick fixes, an outline, formatting and colours

It looks at the files in the same folder, because that's where `import` looks.

## Neovim

Tested with 0.9.5. Put this in `init.lua`, with `sprout` on your `PATH` or its full path in `cmd`:

```lua
vim.filetype.add({ extension = { sp = "sprout" } })
vim.api.nvim_create_autocmd("FileType", { pattern = "sprout", callback = function(a)
  vim.lsp.start({ name = "sprout", cmd = { "sprout", "lsp" }, root_dir = vim.fs.dirname(vim.api.nvim_buf_get_name(a.buf)) })
end })
```

## Helix

Not tested yet. In `languages.toml`:

```toml
[language-server.sprout]
command = "sprout"
args = ["lsp"]

[[language]]
name = "sprout"
scope = "source.sprout"
file-types = ["sp"]
comment-token = "#"
language-servers = ["sprout"]
```

## Emacs (29 or later)

Not tested yet:

```elisp
(define-derived-mode sprout-mode prog-mode "Sprout" (setq-local comment-start "# "))
(add-to-list 'auto-mode-alist '("\\.sp\\'" . sprout-mode))
(with-eval-after-load 'eglot (add-to-list 'eglot-server-programs '(sprout-mode . ("sprout" "lsp"))))
```

## VS Code

VS Code starts language servers only through an extension, and this repository doesn't have one that does.

## What it can't do

- Rename a field that's used on a value whose type isn't known: it says which line.
- See files in other folders.
