# TikZ → SVG for the site's Markdown (web/src/lib/tikz.ts). See tikz/README.md.
#
# Only the TeX Live it needs, from the frozen TeX Live 2025 (the same files every
# build), on nothing but a static busybox (sh, httpd) and the C library: about 100 MB.
# TL_REPO: any mirror of systems/texlive/2025/tlnet-final, e.g.
#   https://ftp.tu-chemnitz.de/pub/tug/historic/systems/texlive/2025/tlnet-final
#   https://mirrors.tuna.tsinghua.edu.cn/tex-historic-archive/systems/texlive/2025/tlnet-final
FROM debian:trixie-slim AS tex
# Empty (compose passes TIKZ_TL_REPO, often unset): the default.
ARG TL_REPO=
ENV TL_REPO=${TL_REPO:-https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/2025/tlnet-final}
RUN apt-get update \
    && apt-get install -y --no-install-recommends perl wget ca-certificates xz-utils busybox-static \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /build
# latex (pdfTeX writing DVI) and dvisvgm; TikZ, pgfplots, tikz-cd; the AMS packages and
# fonts (Type 1, so that dvisvgm can turn the letters into paths).
RUN wget -q --tries=3 "$TL_REPO/install-tl-unx.tar.gz" \
    && tar xzf install-tl-unx.tar.gz --strip-components=1 \
    && printf '%s\n' "selected_scheme scheme-infraonly" "TEXDIR /opt/texlive" \
         "TEXMFLOCAL /opt/texlive/texmf-local" "TEXMFSYSVAR /opt/texlive/texmf-var" \
         "TEXMFSYSCONFIG /opt/texlive/texmf-config" "option_doc 0" "option_src 0" \
         "instopt_adjustpath 0" > profile \
    && ./install-tl -profile profile -repository "$TL_REPO" \
    && ln -s "$(ls /opt/texlive/bin)" /opt/texlive/bin/current \
    # tlmgr says "error" when a prefetch fails and it downloads the file again: check the result instead.
    && (/opt/texlive/bin/current/tlmgr --repository "$TL_REPO" install \
         latex-bin latex l3backend amsmath amsfonts cm pgf xcolor pgfplots tikz-cd dvisvgm || true) \
    && /opt/texlive/bin/current/kpsewhich tikz.sty pgfplots.sty tikz-cd.sty amssymb.sty \
         pgfsys-dvisvgm.def cmr10.pfb \
    && /opt/texlive/bin/current/kpsewhich -engine=pdftex latex.fmt \
    # What latex and dvisvgm don't use: LuaTeX, the package database, metrics for other programs.
    && rm -rf /opt/texlive/tlpkg /opt/texlive/install-tl /opt/texlive/texmf-dist/tex/luatex \
         /opt/texlive/texmf-dist/fonts/afm /opt/texlive/texmf-dist/fonts/opentype \
         /opt/texlive/texmf-var/web2c/luatex /opt/texlive/texmf-var/web2c/luahbtex \
         /opt/texlive/texmf-var/web2c/*.log /opt/texlive/texmf-var/web2c/*/*.log \
    && cd /opt/texlive/bin/current && rm -f lua* texlua* dvilua* tlmgr man \
    && /opt/texlive/bin/current/mktexlsr >/dev/null
# The root file system: busybox, the C library the TeX programs were linked with, TeX Live.
RUN mkdir -p /root-fs/bin /root-fs/opt /root-fs/www/cgi-bin \
    && install -d -m 1777 /root-fs/tmp \
    && cp /bin/busybox /root-fs/bin/ \
    && for f in pdftex dvisvgm kpsewhich; do ldd "$(readlink -f /opt/texlive/bin/current/$f)"; done \
       | grep -o '/[^ ]*' | sort -u | xargs -I{} cp --parents -L {} /root-fs/ \
    && cp --parents /etc/ld.so.cache /root-fs/ \
    && mv /opt/texlive /root-fs/opt/

FROM scratch
COPY --from=tex /root-fs/ /
RUN ["/bin/busybox", "--install", "-s", "/bin"]
COPY preamble.tex /etc/tikz/preamble.tex
COPY render.sh /www/cgi-bin/render
COPY health.sh /www/cgi-bin/health
ENV PATH=/opt/texlive/bin/current:/bin HOME=/tmp TEXMFVAR=/tmp/texmf-var
# Any user: the compose file runs it as nobody, on a read-only root with /tmp in memory.
EXPOSE 8080
CMD ["httpd", "-f", "-p", "8080", "-h", "/www"]
