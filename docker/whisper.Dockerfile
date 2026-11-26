# Speech recognition: whisper.cpp's HTTP server on the CPU, with the model baked into the image.
# The model is checked against its SHA-256 at build time.
#
# GGML_NATIVE=ON tunes the build for the CPU it is built on (AVX2/AVX-512 or NEON), which is
# right when the server builds its own image (Coolify, `docker compose up --build`). Use
# --build-arg GGML_NATIVE=OFF to build an image for a different machine.
FROM debian:trixie-slim AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
ARG WHISPER_CPP_REF=v1.9.5
RUN git clone --depth 1 --branch "${WHISPER_CPP_REF}" https://github.com/ggml-org/whisper.cpp.git /src
WORKDIR /src
ARG GGML_NATIVE=ON
RUN cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE="${GGML_NATIVE}" \
      -DWHISPER_BUILD_TESTS=OFF \
 && cmake --build build -j"$(nproc)" --target whisper-server
ARG WHISPER_MODEL=ggml-small-q5_1.bin
ARG WHISPER_MODEL_SHA256=ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb
RUN curl -fL -o /model.bin "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${WHISPER_MODEL}" \
 && echo "${WHISPER_MODEL_SHA256}  /model.bin" | sha256sum -c -

FROM debian:trixie-slim AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgomp1 curl \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 whisper
COPY --from=build /src/build/bin/whisper-server /usr/local/bin/whisper-server
COPY --from=build /model.bin /models/model.bin
USER whisper
ENV WHISPER_THREADS=4
EXPOSE 8178
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s --retries=3 \
  CMD curl -fs -o /dev/null http://127.0.0.1:8178/ || exit 1
# Same flags as scripts/start-local.sh.
CMD ["sh", "-c", "exec whisper-server -m /models/model.bin --host 0.0.0.0 --port 8178 -l auto -t \"$WHISPER_THREADS\" --suppress-nst --no-language-probabilities"]
