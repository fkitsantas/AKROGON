FROM node:24-bookworm
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends apache2 libapache2-mod-passenger unzip >/dev/null && useradd -m lodge && chmod 755 /home/lodge
COPY akrogon-0.0.1.zip /home/lodge/
USER lodge
RUN cd /home/lodge && mkdir public_html && unzip -q akrogon-0.0.1.zip
COPY --chown=lodge config.json /home/lodge/akrogon/shared/config.json
USER root
COPY site.conf /etc/apache2/sites-enabled/000-default.conf
CMD ["apachectl","-D","FOREGROUND"]
