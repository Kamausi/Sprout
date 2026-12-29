#!/usr/bin/env python3
"""Adds Sprout to a copy of Linguist, GitHub's list of languages:  python3 tools/linguist.py FOLDER

FOLDER is a fresh copy of https://github.com/github-linguist/linguist. It gets Sprout's entry, sample programs, and a rule that tells
Sprout's files from the pictures that games keep in .spr files, with a test for it. What's left to do, and the text for the request,
are printed at the end. GitHub closes such requests until about 2,000 .spr files by other people are on it, so look at that first:
the link is in the text. When Sprout is on the list, the line about .spr has to go from .gitattributes in every repository."""
import os, re, shutil, sys
HOME = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
if len(sys.argv) != 2 or not os.path.exists(os.path.join(sys.argv[1], 'lib/linguist/languages.yml')): sys.exit(__doc__)
at = lambda f: os.path.join(sys.argv[1], f)
SAMPLES = {'arrays.spr': 'std/arrays.spr', 'matrix.spr': 'std/checked/matrix.spr', 'stats.spr': 'std/stats.spr', 'list.spr': 'examples/pages/list.spr'}
COLOR = '#008A17'
# lines that only a program in Sprout has: "import name", "fn name(", "let name =", "var name: type =", "struct Name {", "enum Name {"
RULE = r'^[ \t]*(?:import[ \t]+[a-z_]\w*[ \t]*\r?$|fn[ \t]+[a-z_]\w*\(|(?:let|var)[ \t]+[a-z_]\w*[ \t]*(?::[^=\n]*)?=|(?:struct|enum)[ \t]+[A-Z]\w*[ \t]*\{)'

def insert(f, entry, before, key):
    """Puts `entry` in front of the first line that matches `before` and whose name comes after `key`."""
    s = open(at(f), encoding='utf-8').read()
    if entry in s: print(f'  {f}: there already'); return
    for m in re.finditer(before, s, re.M):
        if m[1] > key: open(at(f), 'w', encoding='utf-8').write(s[:m.start()] + entry + s[m.start():]); print(f'  {f}'); return
    sys.exit(f'{f} looks different from what this script knows')

print('Added:')
insert('lib/linguist/languages.yml', f'Sprout:\n  type: programming\n  color: "{COLOR}"\n  extensions:\n  - ".spr"\n  tm_scope: source.sprout\n  ace_mode: text\n', r'^([A-Z][^\n:]*):$', 'Sprout')
insert('lib/linguist/generic.yml', '- ".spr"\n', r'^- "(\.[^"]*)"$', '.spr')
insert('lib/linguist/heuristics.yml', f"- extensions: ['.spr']\n  rules:\n  - language: Sprout\n    pattern: '{RULE}'\n", r"^- extensions: \['(\.[^']*)'", '.spr')
insert('test/test_heuristics.rb', '''  def test_spr_by_heuristics
    assert_heuristics({
      "Sprout" => Dir.glob("#{fixtures_path}/Generic/spr/Sprout/*"),
      nil => Dir.glob("#{fixtures_path}/Generic/spr/nil/*")
    })
  end

''', r'^  def test_(\w+)_by_heuristics$', 'spr')
for d in ['samples/Sprout', 'test/fixtures/Generic/spr/Sprout', 'test/fixtures/Generic/spr/nil']: os.makedirs(at(d), exist_ok=True)
for name, f in SAMPLES.items():
    for d in ['samples/Sprout', 'test/fixtures/Generic/spr/Sprout']: shutil.copyfile(os.path.join(HOME, f), at(f'{d}/{name}'))
# made up for this, in the way games describe their moving pictures
open(at('test/fixtures/Generic/spr/nil/coin.spr'), 'w').write('''// A coin that turns
sprite "Coin"
{
    source_file "images/items.png"
    source_rect 0 48 128 16
    frame_size  16 16
    hot_spot    8 8

    animation 0
    {
        repeat  TRUE
        fps     12
        data    0 1 2 3 4 5 6 7
    }
}
''')
open(at('test/fixtures/Generic/spr/nil/arrow.spr'), 'w').write('8 5\n' + '\n'.join(['...#....', '...##...', '#######.', '...##...', '...#....']) + '\n')
print('  samples and test files')

print(f'''
In that folder, with Docker running:

  script/bootstrap
  script/add-grammar https://github.com/Kamausi/Sprout
  script/update-ids
  bundle exec rake test
  bundle exec script/cross-validation --test

The request, with their form filled in:

  Title: Add Sprout

  ## Description
  [Sprout](https://github.com/Kamausi/Sprout) is a programming language that runs as JavaScript, as WebAssembly and natively, and can prove what a program promises.
  Other files end in `.spr` too, mostly pictures for games, so the extension is on the list of generic ones, and a rule finds Sprout by its lines.

  ## Checklist:
  - [ ] **I am adding a new language.**
    - [ ] The extension of the new language is used in hundreds of repositories on GitHub.com.
      - Search results for each extension:
        - https://github.com/search?type=code&q=NOT+is%3Afork+NOT+user%3AKamausi+path%3A*.spr+%2F%28%3F-i%29%5E%5Cs*%28fn%7Clet%7Cvar%29+%5Cw%2F
    - [ ] I have included a real-world usage sample for all extensions added in this PR:
      - Sample source(s):
''' + ''.join(f'        - https://github.com/Kamausi/Sprout/blob/main/{f}\n' for f in SAMPLES.values()) + f'''      - Sample license(s): MIT
    - [ ] I have included a syntax highlighting grammar: https://github.com/Kamausi/Sprout (`editors/vscode/syntaxes/sprout.tmLanguage.json`)
    - [ ] I have added a color
      - Hex value: `{COLOR}`
      - Rationale: the green in which Sprout draws itself in its own charts. A sprout is green.
    - [ ] I have updated the heuristics to distinguish my language from others using the same extension.''')
