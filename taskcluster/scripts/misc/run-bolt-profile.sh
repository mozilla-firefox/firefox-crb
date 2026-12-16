#! /bin/bash -vex

set -x -e

: UPLOAD_PATH   ${UPLOAD_PATH:=$HOME/artifacts}
export UPLOAD_PATH

####
# Taskcluster friendly wrapper to collect a BOLT profile of libxul
####

BOLT_RUNDIR=$PWD/bolt-run

mkdir -p $BOLT_RUNDIR
mkdir -p $UPLOAD_PATH
mv $MOZ_FETCHES_DIR/firefox $BOLT_RUNDIR

# The packaged libxul was optimized with BOLT and stripped. Profile the linker
# output instead, which later builds can match the profile to.
mv $MOZ_FETCHES_DIR/prebolt/libxul.so $BOLT_RUNDIR/firefox/libxul.so

./mach bolt-profile \
    --binary $BOLT_RUNDIR/firefox/firefox \
    --extended-corpus $MOZ_FETCHES_DIR/pgo-extended-corpus \
    --output $BOLT_RUNDIR/libxul.yaml

xz -T0 -3 -c $BOLT_RUNDIR/libxul.yaml > $UPLOAD_PATH/libxul.yaml.xz
