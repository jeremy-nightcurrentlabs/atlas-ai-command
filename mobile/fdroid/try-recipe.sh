#!/usr/bin/env bash
# Builds the app the way F-Droid does, from the commit that is checked out. .github/workflows/fdroid.yml runs this inside
# F-Droid's own image, whose rules are followed here: https://gitlab.com/fdroid/fdroiddata/-/blob/master/.gitlab-ci.yml
#   try-recipe.sh <folder with the repository> <version> <its number for the stores> <folder for the result>
# With "published" as the version, the recipe is tried word for word. F-Droid's program then also takes our signed file from the
# releases page, and stops when that is not the same as what it built.
set -eu
from=$1 version=$2 number=$3 to=$4 id=com.atlasaicommand.mobile
# shellcheck disable=SC1091 # it is in the image
. /etc/profile.d/bsenv.sh
: "${fdroidserver:?}" "${home_vagrant:?}"
apt-get -qq update && apt-get -qq install -y sudo git openjdk-21-jdk-headless > /dev/null
update-alternatives --set java /usr/lib/jvm/java-21-openjdk-amd64/bin/java
[ -x "$fdroidserver/fdroid" ] || git clone -q --depth 1 https://gitlab.com/fdroid/fdroidserver.git "$fdroidserver"
[ ! -d "$home_vagrant/gradlew-fdroid/.git" ] || git -C "$home_vagrant/gradlew-fdroid" pull -q || true
git config --system --add safe.directory '*'
mkdir -p "$home_vagrant"/{metadata,config,build,logs,tmp,unsigned,.android,.gradle}
# F-Droid's own list of categories and their pictures.
git clone -q --depth 1 --filter=blob:none --sparse https://gitlab.com/fdroid/fdroiddata.git /tmp/data && git -C /tmp/data sparse-checkout set config && cp -R /tmp/data/config/. "$home_vagrant/config/"
# The version and the commit that are here, so that a change can be tried before it is published. The commit must be on GitHub.
commit=$(git -C "$from" rev-parse HEAD)
if [ "$version" = published ]; then
  sed '/^#/d' "$from/mobile/fdroid/$id.yml" > "$home_vagrant/metadata/$id.yml"
  number=$(sed -n 's/^CurrentVersionCode: //p' "$home_vagrant/metadata/$id.yml")
else sed -e '/^#/d' -e '/^Binaries: /d' -e "s|versionName: .*|versionName: $version|" -e "s|versionCode: .*|versionCode: $number|" -e "s|commit: .*|commit: $commit|" \
  -e "s|^CurrentVersion: .*|CurrentVersion: $version|" -e "s|^CurrentVersionCode: .*|CurrentVersionCode: $number|" "$from/mobile/fdroid/$id.yml" > "$home_vagrant/metadata/$id.yml"; fi
chown -R vagrant "$home_vagrant"
cd "$home_vagrant"
run() { sudo --preserve-env --user vagrant env PATH="$fdroidserver:$PATH" PYTHONPATH="$fdroidserver" PYTHONUNBUFFERED=true HOME="$home_vagrant" GRADLE_USER_HOME="$home_vagrant/.gradle" fdroid "$@"; }
# First the recipe itself.
run rewritemeta "$id"; diff <(sed '/^#/d' "$from/mobile/fdroid/$id.yml" | grep -vE '^( *(- )?(versionName|versionCode|commit)|CurrentVersion|CurrentVersionCode|Binaries):') <(grep -vE '^( *(- )?(versionName|versionCode|commit)|CurrentVersion|CurrentVersionCode|Binaries):' "metadata/$id.yml") || { echo "F-Droid writes the recipe differently" >&2; exit 1; }
run lint "$id" || { echo "F-Droid finds fault with the recipe" >&2; exit 1; }
unset CI
run build --verbose --test --refresh-scanner --on-server --no-tarball "$id:$number"
cp "tmp/${id}_$number.apk" "$to/"
