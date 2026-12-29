# What `text` makes of bytes that aren't proper text: each stretch that can't be read is one U+FFFD (65533), and
# the mark that some files start with, to say that they're UTF-8, is left out.
fn letters(s: str) -> str { var h = str(len(s)) + ":"; for i in 0..len(s) { h += " " + str(code(s[i]) or 0) }; h }
fn show(xs: [int]) { let b = bytes_from(xs); print(letters(text(b)), "/", letters(text(slice(b, 1, len(b)) or b))) }

show([72, 105])
show([200, 65, 66])
show([65, 0xe2, 0x82])                               # it stops halfway
show([0xf0, 0x9f, 0x98, 0x80])                       # one letter that takes four bytes, and two places here
show([0x80, 0x80, 65])
show([0xc0, 0x80, 65])                               # longer than it needs to be: that doesn't count
show([0xe0, 0x80, 0x80, 65])
show([0xed, 0xa0, 0x80, 65])                         # half of a pair
show([0xf4, 0x90, 0x80, 0x80, 65])                   # beyond the last letter there is
show([0xe2, 65, 0x82])
show([0xf0, 0x9f, 65, 65])
show([0xef, 0xbb, 0xbf, 65])                         # the mark
show([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 66])       # only the first one
show([65, 0xef, 0xbb, 0xbf])                         # and only at the start
show([0xef, 0xbb])
