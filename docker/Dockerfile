# Builds the lodge's copy of Akrogon from the release zip that sits beside this file (see docs/docker.md).
# The tags are exact on purpose: a newer image is tried by the project first, never by a lodge by surprise.
ARG UNPACK_IMAGE=alpine:3.24.2
ARG NODE_IMAGE=node:24.21.0-bookworm-slim

FROM ${UNPACK_IMAGE} AS unpack
COPY akrogon-*.zip akrogon-*.zip.sha256 /in/
RUN cd /in && set -- ./akrogon-*.zip && \
    if [ "$#" -ne 1 ]; then echo "ERROR: the docker folder must hold exactly one akrogon-<version>.zip, and it holds $#. Remove the others, with their .sha256 files." >&2; exit 1; fi && \
    sha256sum -c "$1.sha256" && unzip -q "$1" -d /out

FROM ${NODE_IMAGE}
# These are volumes at run time; Docker gives a new volume the owner they have here.
RUN install -d -o node -g node /akrogon /run/secrets/db /run/secrets/tick /run/secrets/tunnel
# Only the first start copies this into the /akrogon volume. Later versions arrive through Updates in the app.
COPY --from=unpack --chown=node:node /out/akrogon /opt/akrogon-seed
COPY main.cjs listen.cjs /opt/docker/
USER node
WORKDIR /akrogon
ENV NODE_ENV=production
ENTRYPOINT ["node", "/opt/docker/main.cjs"]
CMD ["start"]
