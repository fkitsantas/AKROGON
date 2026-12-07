#!/bin/bash
set -u; . ./lib.sh
srv(){ case $1 in pg17) echo postgres;; my84) echo mysql;; *) echo mariadb;; esac; }
need(){ docker port $P-$1 >/dev/null 2>&1 || { echo "no container $1"; exit 2; }; }
ALL="m1011 m114 m118 my84 pg17"; for n in $ALL; do need $n; done
mkdir -p hold/mysql hold/postgres
for d in mysql postgres; do mv migrations/$d/*add_description.ts hold/$d/; done
for n in $ALL; do for r in 1 2 3 4 5; do cli $n "create database r$r"; node live.ts "$(url $n r$r)" $(srv $n) 1 > o1-$n-$r.txt 2>&1; echo $? > x1-$n-$r; done; done
for d in mysql postgres; do mv hold/$d/* migrations/$d/; done
for n in $ALL; do for r in 1 2 3 4 5; do MODEL=2 node live.ts "$(url $n r$r)" $(srv $n) 2 > o2-$n-$r.txt 2>&1; echo $? > x2-$n-$r; done; done
for n in $ALL; do echo "##### $n exits v1: $(cat x1-$n-* | tr '\n' ' ') v2: $(cat x2-$n-* | tr '\n' ' ')"; cut -c1-400 o1-$n-1.txt | head -30; cut -c1-400 o2-$n-1.txt | head -20; done
echo "pass $(cat o[12]-*.txt | grep -c ^PASS) fail $(cat o[12]-*.txt | grep -c ^FAIL)"; cat o[12]-*.txt | grep -h ^FAIL | cut -c1-200 | sort | uniq -c
