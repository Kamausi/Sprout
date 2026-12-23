// Structs and enum values that live in a box of their own, for the native backend: the code that makes one, copies one and lets go of one,
// written out for each type.
//
// A box: how many places have it, what it is, and then its slots, 8 bytes each. (A count below zero is never changed: such a box is part
// of the program, or lives in an arena.) "What it is" points to a text, for printing and comparing (`desc` in llvm.js). Right before that
// text stands the function that lets go of whatever is in such a box and then of the box, so the runtime can do that too.
(function (V) {
  'use strict';
  const POOLED = 14;      // boxes of up to this many slots come from lists of free ones, `sprout_pool`. The first word of a free one points to the next
  V.POOLED = POOLED;

  // o:  structs, enums   what they're made of
  //     letter(type)     how a value of this type is counted: 's' a text, 'S' a box, 'a', 'm', 'y' a list, map or bytes; null: it isn't
  //     layout(fields)   -> { at, n }: the slot that each field starts at, and how many there are
  //     quoted(text)     -> [bytes, how LLVM writes them]
  //     arena            does the program have an `arena`? Then the runtime makes the boxes
  V.boxCode = function (o) {
    const out = [], done = new Map(), once = (name, make) => { if (!done.has(name)) { done.set(name, name); const text = make(name); if (text) out.push(text); } return name; };
    const same = (a, b) => a.k === b.k && a.name === b.name, fieldsOf = (t) => (t.k === 'struct' ? structOf(t).fields : enumOf(t).variants.flatMap((v) => v.fields));
    const structOf = (t) => o.structs.get(t.name), enumOf = (t) => o.enums.get(t.name), slotsIn = (fields) => Math.max(1, o.layout(fields).n);
    // the types of the boxes that stand in the slots of a box of this type (not what's in lists and maps)
    const inside = (t) => fieldsOf(t).map((f) => f.type).filter((x) => o.letter(x) === 'S');
    const reaches = (from, to) => { const seen = new Set(), go = (t) => inside(t).some((x) => { if (same(x, to)) return true; if (seen.has(x.name)) return false; seen.add(x.name); return go(x); }); return go(from); };

    // One place more, and one less: was that the last one?
    const more = () => once('@sprout_.more', (me) => `define internal void ${me}(ptr %p) nounwind {
  %n = icmp eq ptr %p, null
  br i1 %n, label %end, label %some
some:
  %c = getelementptr inbounds i8, ptr %p, i64 -16
  %r = load i64, ptr %c
  %m = icmp slt i64 %r, 0
  br i1 %m, label %end, label %up
up:
  %k = add nsw i64 %r, 1
  store i64 %k, ptr %c
  ret void
end:
  ret void
}`);
    const less = () => once('@sprout_.less', (me) => `define internal i1 ${me}(ptr %p) nounwind alwaysinline {
  %c = getelementptr inbounds i8, ptr %p, i64 -16
  %r = load i64, ptr %c
  %m = icmp sgt i64 %r, 1
  br i1 %m, label %down, label %few
down:
  %k = add nsw i64 %r, -1
  store i64 %k, ptr %c
  ret i1 0
few:
  %o = icmp eq i64 %r, 1
  ret i1 %o
}`);
    // A new box, with nothing in its slots yet: whoever makes it fills them at once. When there's no free one the runtime makes more.
    const make = (n) => (o.arena || n > POOLED ? null : once(`@sprout_.box.${n}`, (me) => `define internal ptr ${me}(ptr %d) nounwind alwaysinline {
  %l = getelementptr inbounds ptr, ptr @sprout_pool, i64 ${n}
  %b = load ptr, ptr %l
  %e = icmp eq ptr %b, null
  br i1 %e, label %none, label %some, !prof !910
none:
  %m = call ptr @sprout_struct_new(i64 ${n}, ptr %d)
  ret ptr %m
some:
  %x = load ptr, ptr %b
  store ptr %x, ptr %l
  store i64 1, ptr %b
  %w = getelementptr inbounds i8, ptr %b, i64 8
  store ptr %d, ptr %w
  %p = getelementptr inbounds i8, ptr %b, i64 16
  ret ptr %p
}`));
    // and back again. (@sprout_.pools is false in a build for valgrind: see SPROUT_NO_POOL.)
    const give = (n) => once(`@sprout_.give.${n > POOLED ? 'big' : n}`, (me) => (n > POOLED ? `define internal void ${me}(ptr %p) nounwind alwaysinline {
  %b = getelementptr inbounds i8, ptr %p, i64 -16
  call void @sprout_box_free(ptr %b)
  ret void
}` : `define internal void ${me}(ptr %p) nounwind alwaysinline {
  %b = getelementptr inbounds i8, ptr %p, i64 -16
  %k = load i1, ptr @sprout_.pools
  br i1 %k, label %pool, label %free
pool:
  %l = getelementptr inbounds ptr, ptr @sprout_pool, i64 ${n}
  %x = load ptr, ptr %l
  store ptr %x, ptr %b
  store ptr %b, ptr %l
  ret void
free:
  call void @sprout_box_free(ptr %b)
  ret void
}`));

    // Lets go of what's in a box, and of the box, when nobody has it any more and no failure needs it. Boxes of the same type in it
    // wait for their turn in a row, linked through their counts, so that a list of a million pieces doesn't need a million calls inside each
    // other. (A type that comes back by way of another one goes through the runtime, which sees to that.)
    function gone(type) {
      return once(`@sprout_.gone.${type.name}`, (me) => {
        const lines = []; let k = 0, now = 'entry'; const w = (x) => lines.push(`  ${x}`), t = () => `%t${k++}`, at = (l) => { lines.push(`${l}:`); now = l; }, label = () => `l${k++}`;
        const again = inside(type).some((x) => same(x, type)), ends = [];
        // the counted fields of a box, from this slot on
        const empty = (fields, from) => {
          let row = '%row'; const places = o.layout(fields).at;
          fields.forEach((f, i) => {
            const c = o.letter(f.type); if (!c) return;
            const p = t(), v = t(); w(`${p} = getelementptr inbounds i64, ptr %p, i64 ${places[i] + from}`); w(`${v} = load ptr, ptr ${p}`);
            if (c === 's') { w(`call void @sprout_.drop(ptr ${v})`); return; }
            if (c !== 'S' || (!same(f.type, type) && reaches(f.type, type))) { w(`call void @sprout_.free(ptr ${v}, i8 ${c.charCodeAt(0)})`); return; }
            if (type.k === 'enum' && f.type.k === 'struct') { w(`call void ${free(f.type)}(ptr ${v})`); return; }      // (see `free`)
            const last = t(), go = label(), next = label(), was = now; w(`${last} = call i1 ${less()}(ptr ${v})`); w(`br i1 ${last}, label %${go}, label %${next}`); at(go);
            if (same(f.type, type)) { const q = t(), r = t(); w(`${q} = getelementptr inbounds i8, ptr ${v}, i64 -16`); w(`store ptr ${row}, ptr ${q}`); w(`br label %${next}`); at(next); w(`${r} = phi ptr [ ${v}, %${go} ], [ ${row}, %${was} ]`); row = r; }
            else { w(`call void ${gone(f.type)}(ptr ${v})`); w(`br label %${next}`); at(next); }
          });
          w(`call void ${give(Math.max(1, o.layout(fields).n + from))}(ptr %p)`); ends.push([row, now]); w('br label %over');
        };
        at('entry'); w('br label %round'); at('round');
        w(`%p = phi ptr [ %first, %entry ]${again ? ', [ %next, %more ]' : ''}`); if (again) w('%row = phi ptr [ null, %entry ], [ %rest, %more ]');
        if (type.k === 'struct') empty(structOf(type).fields, 0);
        else {
          const cases = enumOf(type).variants.map((v, i) => [v, i]).filter(([v]) => v.fields.length); w('%case = load i64, ptr %p'); w(`switch i64 %case, label %none [ ${cases.map(([, i]) => `i64 ${i}, label %case${i}`).join(' ')} ]`);
          for (const [v, i] of cases) { at(`case${i}`); empty(v.fields, 1); }
          at('none'); w('unreachable');      // (a case without fields is part of the program)
        }
        at('over');
        if (again) {
          w(`%next = phi ptr ${ends.map(([v, l]) => `[ ${v}, %${l} ]`).join(', ')}`); w('%end = icmp eq ptr %next, null'); w('br i1 %end, label %out, label %more');
          at('more'); w('%link = getelementptr inbounds i8, ptr %next, i64 -16'); w('%rest = load ptr, ptr %link'); w('br label %round'); at('out');
        }
        w('ret void');
        return [`define internal void ${me}(ptr %first) nounwind {`, ...lines, '}'].join('\n');
      });
    }
    // One place less has this box, or none (null). A struct that's let go of in a `try` waits until that's over, because undoing may write
    // to its fields: the runtime sees to that. Nothing in an enum value is ever changed, so those don't wait.
    const free = (type) => once(`@sprout_.free.${type.name}`, (me) => `define internal void ${me}(ptr %p) nounwind {
  %n = icmp eq ptr %p, null
  br i1 %n, label %end, label %some
some:
  %l = call i1 ${less()}(ptr %p)
  br i1 %l, label %last, label %end
last:
${type.k === 'enum' ? '' : `  %d = load i64, ptr @sprout_tx_depth, !tbaa !903
  %z = icmp eq i64 %d, 0
  br i1 %z, label %now, label %later
later:
  call void @sprout_release(ptr %p, i8 83)
  ret void
now:
`}  call void ${gone(type)}(ptr %p)
  ret void
end:
  ret void
}`);
    // What a box is. key: a name for it, text: what the runtime wants to know
    function what(key, type, text) {
      if (!done.has(key)) { const [n, bytes] = o.quoted(text), g = `@.box.${done.size}`; done.set(key, `getelementptr inbounds (i8, ptr ${g}, i64 8)`); out.push(`${g} = private constant { ptr, [${n} x i8] } { ptr ${gone(type)}, [${n} x i8] c"${bytes}" }, align 16`); }
      return done.get(key);
    }
    // A copy of a struct: the structs in it are copied too, everything else in it is shared. d: what it is
    const copy = (type, whatOf) => (o.arena || slotsIn(structOf(type).fields) > POOLED ? null : once(`@sprout_.copy.${type.name}`, (me) => {
      const fields = structOf(type).fields, { at, n } = o.layout(fields), lines = []; let k = 0; const w = (x) => lines.push(`  ${x}`), t = () => `%t${k++}`, slot = (b, i) => { const p = t(); w(`${p} = getelementptr inbounds i64, ptr ${b}, i64 ${i}`); return p; };
      w(`%b = call ptr ${make(Math.max(1, n))}(ptr ${whatOf(type)})`);
      fields.forEach((f, i) => {
        const c = o.letter(f.type);
        if (!c) { for (let j = at[i]; j < (i + 1 < fields.length ? at[i + 1] : n); j++) { const v = t(); w(`${v} = load i64, ptr ${slot('%p', j)}`); w(`store i64 ${v}, ptr ${slot('%b', j)}`); } return; }
        const v = t(), from = slot('%p', at[i]); w(`${v} = load ptr, ptr ${from}`); let x = v;
        if (f.type.k === 'struct') { x = t(); const sub = copy(f.type, whatOf); w(sub ? `${x} = call ptr ${sub}(ptr ${v})` : `${x} = call ptr @sprout_struct_clone(ptr ${v})`); }
        else if (c === 's') w(`call void @sprout_.keep(ptr ${v})`); else if (c === 'S') w(`call void ${more()}(ptr ${v})`); else w(`call void @sprout_retain(ptr ${v}, i8 ${c.charCodeAt(0)})`);
        w(`store ptr ${x}, ptr ${slot('%b', at[i])}`);
      });
      return [`define internal ptr ${me}(ptr %p) nounwind {`, ...lines, '  ret ptr %b', '}'].join('\n');
    }));
    return { make, more, free, what, copy, text: () => out };
  };
})(globalThis.Sprout = globalThis.Sprout || {});
