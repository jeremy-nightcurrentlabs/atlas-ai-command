// The files of a release, by the end of their names. The names are made by tools/installer/config.cjs and never change.
export const FILES = {
  exe: '.exe', exearm: '-arm64.exe', macarm: '-mac-arm64.dmg', macintel: '-mac-x64.dmg', deb: '.deb', debarm: '-arm64.deb',
  appimage: '.AppImage', appimagearm: '-arm64.AppImage', snap: '-amd64.snap', snaparm: '-arm64.snap', sums: 'SHA256SUMS.txt',
};
/** A file with arm64 in its name is only found by an end that says so. assets/site.js does the same. */
export const fits = (name, end) => name.endsWith(end) && (/arm64/.test(end) || !/arm64/.test(name));
