FROM node:24-bookworm
RUN wget -qO - https://repo.litespeed.sh | bash >/dev/null 2>&1; apt-get install -y -qq --no-install-recommends openlitespeed unzip procps >/dev/null && useradd -m lodge && chmod 755 /home/lodge
COPY akrogon-0.0.1.zip /home/lodge/
USER lodge
RUN cd /home/lodge && mkdir public_html && unzip -q akrogon-0.0.1.zip
COPY --chown=lodge config.json /home/lodge/akrogon/shared/config.json
USER root
RUN mkdir -p /usr/local/lsws/conf/vhosts/lodge
COPY vhconf.conf /usr/local/lsws/conf/vhosts/lodge/
COPY httpd.conf /usr/local/lsws/conf/httpd_config.conf
RUN chown -R lsadm:lsadm /usr/local/lsws/conf
CMD ["sh","-c","/usr/local/lsws/bin/lswsctrl start; sleep infinity"]
