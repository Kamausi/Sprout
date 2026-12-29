#!/usr/bin/env python3
"""Pack the VS Code extension, with the whole compiler inside:  python3 tools/vscode.py [sprout.vsix]

A .vsix is a zip with a manifest. The same sources always give the same bytes."""
import json, os, sys, zipfile
from xml.sax.saxutils import escape, quoteattr
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
out = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(root, 'sprout.vsix'))
os.chdir(root)
p = json.load(open('editors/vscode/package.json', encoding='utf-8'))
version = open('src/index.js', encoding='utf-8').read().split("V.version = '")[1].split("'")[0]
assert p['version'].split('-')[0] == version, f"package.json says {p['version']}, the compiler {version}"

files = {f'extension/{f}': f'editors/vscode/{f}' for f in ['package.json', 'extension.js', 'language.json', 'syntaxes/sprout.tmLanguage.json']}
files['extension/README.md'], files['extension/LICENSE.txt'] = 'editors/vscode/README.md', 'LICENSE'
for top in ['bin', 'src', 'std']:
    for d, _, names in os.walk(top):
        for n in names:
            files[f'extension/sprout/{d}/{n}'.replace(os.sep, '/')] = os.path.join(d, n)

manifest = f'''<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id={quoteattr(p['name'])} Version={quoteattr(p['version'])} Publisher={quoteattr(p['publisher'])}/>
    <DisplayName>{escape(p['displayName'])}</DisplayName>
    <Description xml:space="preserve">{escape(p['description'])}</Description>
    <Categories>{escape(','.join(p['categories']))}</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value={quoteattr(p['engines']['vscode'])}/>
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value={quoteattr(','.join(p['extensionKind']))}/>
    </Properties>
    <License>extension/LICENSE.txt</License>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true"/>
  </Assets>
</PackageManifest>
'''
types = '<?xml version="1.0" encoding="utf-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' + ''.join(
    f'<Default Extension="{e}" ContentType="{t}"/>' for e, t in [('.json', 'application/json'), ('.js', 'application/javascript'), ('.md', 'text/markdown'), ('.txt', 'text/plain'), ('.spr', 'text/plain'), ('.vsixmanifest', 'text/xml')]
) + ''.join(f'<Override PartName="/{n}" ContentType="application/octet-stream"/>' for n in sorted(files) if '.' not in n.rsplit('/', 1)[1]) + '</Types>\n'

with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    def add(name, data):
        i = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0)); i.compress_type = zipfile.ZIP_DEFLATED; i.external_attr = (0o755 if '/bin/' in name else 0o644) << 16
        z.writestr(i, data)
    add('extension.vsixmanifest', manifest); add('[Content_Types].xml', types)
    for name in sorted(files): add(name, open(files[name], 'rb').read())
print(f'{out}: {os.path.getsize(out) // 1024} KB')
