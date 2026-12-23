struct Node { key: i64, left: i64, right: i64 }
fn insert(ns: &mut Vec<Node>, key: i64) {
    if ns.is_empty() { ns.push(Node { key, left: -1, right: -1 }); return; }
    let mut at = 0usize;
    loop {
        let n = &ns[at]; if key == n.key { return; }
        let next = if key < n.key { n.left } else { n.right };
        if next < 0 { ns.push(Node { key, left: -1, right: -1 }); let last = ns.len() as i64 - 1; if key < ns[at].key { ns[at].left = last } else { ns[at].right = last } return; }
        at = next as usize;
    }
}
fn has(ns: &[Node], key: i64) -> i64 {
    let (mut at, mut steps) = (0i64, 0);
    while at >= 0 { let n = &ns[at as usize]; steps += 1; if key == n.key { return steps; } at = if key < n.key { n.left } else { n.right }; }
    0
}
fn main() {
    let mut ns = Vec::new(); let mut seed = 7i64;
    for _ in 0..200000 { seed = seed * 16807 % 2147483647; insert(&mut ns, seed % 1000000); }
    let total: i64 = (0..1000000).map(|k| has(&ns, k)).sum(); println!("{}", total + ns.len() as i64);
}
