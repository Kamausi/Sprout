# Projects and libraries

A single file runs by itself. A project is a folder with a `sprout.json` in it: it says which libraries the program uses, and
which file is the main one, so that you needn't name it each time.

```
sprout new shop react      # a folder with a first page in it, made with React.spr
cd shop
sprout dev                 # shows the page, and anew whenever you save
sprout build               # makes app.html: one file that needs nothing else
```

`sprout` is `bin/sprout` in this repository. To write it like this from any folder, put `bin` on your `PATH`
(`export PATH="$PATH:/where/it/is/Sprout/bin"`).

## The commands

| | |
|---|---|
| `sprout new name [library]` | makes a folder with a `sprout.json` and a first program: the library's own, if it has one |
| `sprout add [library ...]` | uses a library, or takes a newer one of it. Without a name it gets whatever the project uses and this computer doesn't have |
| `sprout remove library` | doesn't use it any more |
| `sprout dev [file]` | shows a page while you write it. A program without a page runs again whenever you save |
| `sprout build [file]` | one HTML file for a page, a native program for anything else |
| `sprout run`, `check`, `verify` | also find the main file by themselves |

`dev` and `build` also take an HTML file of your own: every `<script src="intro.spr"></script>` in it becomes a script that
needs nothing else. That's how [GSAP.spr](https://github.com/Kamausi/GSAP.spr) moves things on a page.

## Libraries

| On Sprout's list | |
|---|---|
| `react` | [React.spr](https://github.com/Kamausi/React.spr): web pages out of parts that change by themselves |
| `gsap` | [GSAP.spr](https://github.com/Kamausi/GSAP.spr): movement on web pages |
| `three` | [three.spr](https://github.com/Kamausi/three.spr): 3D scenes in a web page |

Any other one works too: `sprout add owner/repository` for GitHub, `owner/repository@v2` for a certain branch, tag or commit,
`../that/folder` for one on your computer, or the `https:` address of a `.tar.gz`. What [comes with Sprout](guide.md#built-in-functions)
needs no `add`.

`sprout.json` notes which one it was, down to the last byte:

```json
{
  "title": "shop",
  "main": "app.spr",
  "uses": {
    "react": { "from": "Kamausi/React.spr", "commit": "48bb46d...", "sha256": "d172225d..." }
  }
}
```

So whoever gets your project gets the very same libraries: `sprout run` and the others fetch what's missing by themselves, and
refuse anything that isn't what it was. A library stays as it is until you `sprout add` it again. They lie in one place on your
computer (`~/.cache/sprout/libraries`), for all projects together, and never in the project itself. A file of your own goes
first if both have one of that name.

## While you write

`sprout dev` shows the page at `http://localhost:7700`, or at the next free number (`--port` picks one). When you save, the page
is built anew and the browser loads it again, where it was. What was typed into it is gone, though. If something's wrong, the last
good page stays, with the mistake under it. Other files of the project, such as pictures, are there under their names. An
address that isn't a file's shows the main page, so that a program can make something of it.

It takes half a second to one and a half seconds from saving until the page is ready, depending on the library.

## What runs, and who can look

- **Adding a library runs nothing of it.** It's unpacked and checked, that's all. A library that draws pages does that with a
  JavaScript file of its own, though, and that runs on your computer when you build or show a page with it. Sprout says so when
  you add one that isn't on its list.
- **`sprout dev` answers only to your own computer**, not to other websites that try to ask it, and never shows hidden files or
  anything outside the project. With `--network`, other devices in your network can look, too: good for trying it on a phone.

## A library of your own

Any folder with one `.spr` file in it is a library. With a `sprout.json` it can say more:

```json
{
  "name": "react",
  "about": "web pages out of parts that change by themselves",
  "main": "react.spr",
  "page": "build.js",
  "needs": "0.7.0",
  "start": { "app.spr": "examples/start.spr" }
}
```

| | |
|---|---|
| `name`, `main` | what `import` calls it, and its file. Programs in the library's own folder can import it too, such as its examples |
| `about` | shown when somebody adds it |
| `uses` | libraries it needs itself: they come along |
| `needs` | the oldest Sprout it works with |
| `start` | what `sprout new` begins with: names in the new project, and where they are in the library. The first one becomes the main file |
| `page` | a JavaScript file that makes a page of a program. It exports `page(src, o)`, which gives a whole page, or `script(src, o)`, for a page that's there already. `check(src, o)` may play the program for a moment and throw what goes wrong then. `o` holds `{ S, name, title, modules, readFile, dev }`: `S` is the compiler ([its functions](../src/index.js)) |
