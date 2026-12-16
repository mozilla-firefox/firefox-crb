#!/bin/bash
set -x -e -v

export PATH="$MOZ_FETCHES_DIR/clang/bin:$PATH"

case "$1" in
x86_64-unknown-linux-gnu)
    CC="clang --sysroot=$MOZ_FETCHES_DIR/sysroot-x86_64-linux-gnu"
    ;;
aarch64-unknown-linux-gnu)
    TARGET=$1
    CC="clang --target=$TARGET --sysroot=$MOZ_FETCHES_DIR/sysroot-aarch64-linux-gnu"
    ;;
*-apple-darwin)
    TARGET=$1
    . $GECKO_PATH/taskcluster/scripts/misc/macos-setup.sh
    CC="$MACOS_CC $MACOS_CFLAGS"
    ;;
esac

cd $MOZ_FETCHES_DIR/make

# --disable-nls builds make without message translations, and --without-guile
# builds it without GNU Guile scripting support.
common_configure_args=(CC="$CC" AR=llvm-ar RANLIB=llvm-ranlib LDFLAGS=-fuse-ld=lld --disable-nls --without-guile ${TARGET:+--host=$TARGET})
common_make_args="-j$(nproc)"

# Experimental evidence show that LTO is not profitable, but PGO is, so perform
# a PGO build. Only apply those if we're not cross-compiling.
case "$1" in
    *-apple-darwin)
        # No PGO
        ./configure "${common_configure_args[@]}"
        make $common_make_args
        ;;
    *)
        # PGO instrumentation step
        mkdir _build_instr
        pushd _build_instr
        ../configure "${common_configure_args[@]}" CFLAGS=-fprofile-generate\ -O2\ -g
        make $common_make_args
        popd

        # PGO profiling step
        mkdir _build_profile
        pushd _build_profile
        ../configure "${common_configure_args[@]}"
        ../_build_instr/make $common_make_args
        llvm-profdata merge *.profraw -o ../merged.profdata
        popd

        # build step
        ./configure "${common_configure_args[@]}" CFLAGS=-fprofile-use=$PWD/merged.profdata\ -O2\ -g
        make $common_make_args
        ;;
esac

mkdir mozmake
cp make mozmake/gmake

tar -acvf mozmake.tar.zst mozmake
mkdir -p $UPLOAD_DIR
cp mozmake.tar.zst $UPLOAD_DIR
