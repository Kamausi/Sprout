# Your own types can share a name with a library's, and module.Type names the library's one.
import stats
import matrix
import navmesh

struct Line { from: str, to: str }
struct Matrix { name: str }
enum NavMesh { Missing, Ready(mesh: navmesh.NavMesh) }

let route = Line { from: "Oslo", to: "Rome" }
let trend: stats.Line = stats.fit([1.0, 2.0, 3.0], [2.0, 4.0, 6.0]) or stats.Line { slope: 0.0, start: 0.0, r: 0.0 }
print(route, trend.slope, stats.Line { slope: 2.0, start: 0.0, r: 1.0 })

# in parameters, lists, maps, struct fields and return types
struct Both { mine: [Line], theirs: [stats.Line], named: map[matrix.Matrix] }
fn steepest(lines: [stats.Line]) -> stats.Line {
  var best = stats.Line { slope: 0.0, start: 0.0, r: 0.0 }
  for l in lines { if l.slope > best.slope { best = l } }
  best
}
fn steeper(l: inout stats.Line, by: float) { l.slope += by }
var lines = [stats.Line { slope: 1.5, start: 0.0, r: 1.0 }, stats.Line { slope: 0.5, start: 2.0, r: 1.0 }]
var top = steepest(lines)
steeper(&top, 2.0)
print(top, steepest(lines).slope, (lines[1] or top) == top)
var named: map[matrix.Matrix] = dict()
named["one"] = matrix.identity(1)
let b = Both { mine: [route], theirs: lines, named: named }
print(b)
print(kind(route), kind(top), type_name(stats.Line), type_name([matrix.Matrix]))

# an enum called like a library's struct, holding one
fn squares(m: NavMesh) -> int { match m { Missing => -1, Ready(mesh) => navmesh.count(mesh) } }
print(squares(NavMesh.Missing), squares(NavMesh.Ready(navmesh.empty())), Matrix { name: "mine" })

# a function made for a type
fn two(T: type, v: T) -> [T] { [v, v] }
print(two(stats.Line, top), two(Line, route))

# worked out while compiling
let steep = comptime stats.Line { slope: 2.0 * 4.0, start: 1.0, r: 1.0 }
print(steep, steep == stats.Line { slope: 8.0, start: 1.0, r: 1.0 })

# a type nothing else has can still be used without its module
let w: NavWalker = navmesh.person(0.5)
let same: navmesh.NavWalker = w
print(w == same)
