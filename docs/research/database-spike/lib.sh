P=akrogon-research
cli(){ case $1 in pg17) docker exec -e PGPASSWORD=research $P-$1 psql -h 127.0.0.1 -U postgres -qc "$2";; my84) docker exec -e MYSQL_PWD=research $P-$1 mysql -h127.0.0.1 -uroot -e "$2";; *) docker exec -e MYSQL_PWD=research $P-$1 mariadb -h127.0.0.1 -uroot -e "$2";; esac; }
url(){ port=$(docker port $P-$1 | head -1 | sed 's/.*://'); case $1 in pg17) echo postgres://postgres:research@127.0.0.1:$port/$2;; *) echo mysql://root:research@127.0.0.1:$port/$2;; esac; }
