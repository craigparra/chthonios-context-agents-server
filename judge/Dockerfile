# The tools of one language, over an image of the agents server, so that it can judge bodies in that language. Each target
# is one language, and judge/build.sh puts one over another. The published image has none. See docs/container.md.
#
# The names in FLOW_JUDGE_IMAGES are the ones an emitted package gives as its image: keep them as tools/lang-images.env of
# chthonios-context-flow-server has them.
ARG BASE
ARG JS_IMAGE=node:22.24.0-slim
ARG JAVA_IMAGE=maven:3.9.16-eclipse-temurin-21
ARG RS_IMAGE=rust:1.100.1-slim

# Python of the same version, built for the Debian that the agents server's image is.
FROM python:3.12-slim-bookworm AS from-py
FROM ${JS_IMAGE} AS from-js
FROM ${JAVA_IMAGE} AS from-java
FROM ${RS_IMAGE} AS from-rs
RUN mv "$(rustc --print sysroot)" /opt/rust

# The judge's tools come first on the path. The agents server itself is started by its own node, whose path is whole.
FROM ${BASE} AS tools
USER root
ENV PATH=/opt/judge/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
RUN mkdir -p /opt/judge/bin
CMD ["/usr/local/bin/node", "src/live/server.ts", "/config/assignment.json"]

FROM tools AS py
RUN apt-get update && apt-get install -y --no-install-recommends libffi8 libbz2-1.0 liblzma5 libsqlite3-0 zlib1g libuuid1 libssl3 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=from-py /usr/local/bin/python3.12 /usr/local/bin/python3.12
COPY --from=from-py /usr/local/lib/libpython3.12.so.1.0 /usr/local/lib/libpython3.12.so.1.0
COPY --from=from-py /usr/local/lib/python3.12 /usr/local/lib/python3.12
RUN ldconfig && ln -s /usr/local/bin/python3.12 /opt/judge/bin/python && ln -s /usr/local/bin/python3.12 /opt/judge/bin/python3 && python -c 'import ssl, sqlite3, ctypes, lzma, bz2'
ENV FLOW_JUDGE_IMAGES="${FLOW_JUDGE_IMAGES} python:3.12-slim"
USER node

FROM tools AS js
ARG JS_IMAGE
COPY --from=from-js /usr/local/bin/node /opt/judge/bin/node
COPY --from=from-js /usr/local/lib/node_modules/npm /opt/judge/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /opt/judge/bin/npm && npm --version
ENV FLOW_JUDGE_IMAGES="${FLOW_JUDGE_IMAGES} ${JS_IMAGE}"
USER node

FROM tools AS java
ARG JAVA_IMAGE
COPY --from=from-java /opt/java/openjdk /opt/java/openjdk
COPY --from=from-java /usr/share/maven /usr/share/maven
RUN ln -s /opt/java/openjdk/bin/java /opt/java/openjdk/bin/javac /usr/share/maven/bin/mvn /opt/judge/bin/ && mvn -q --version
ENV FLOW_JUDGE_IMAGES="${FLOW_JUDGE_IMAGES} ${JAVA_IMAGE}"
USER node

FROM tools AS rs
ARG RS_IMAGE
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev && rm -rf /var/lib/apt/lists/*
COPY --from=from-rs /opt/rust /opt/rust
RUN ln -s /opt/rust/bin/cargo /opt/rust/bin/rustc /opt/rust/bin/rustdoc /opt/judge/bin/ && cargo --version && rustc --version
ENV FLOW_JUDGE_IMAGES="${FLOW_JUDGE_IMAGES} ${RS_IMAGE}"
USER node
