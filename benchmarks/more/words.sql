-- Counting 2 million words, in SQL (SQLite)
create temp table v(i integer primary key, w text);
insert into v(i, w) select key, value from json_each('["time", "person", "year", "way", "day", "thing", "man", "world", "life", "hand", "part", "child", "eye", "woman", "place", "work", "week", "case", "point", "government", "company", "number", "group", "problem", "fact"]');
with recursive g(i, s) as (select 1, 7 * 16807 % 2147483647 union all select i + 1, s * 16807 % 2147483647 from g where i < 2000000),
  c as (select v.w || (s % 97) as k, count(*) as n from g join v on v.i = s % 25 group by k)
select count(*) * 100000 + max(n) from c;
