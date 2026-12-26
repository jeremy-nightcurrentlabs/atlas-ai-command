# Handing the app in to F-Droid

F-Droid's rules are its [inclusion policy](https://f-droid.org/docs/Inclusion_Policy/). This is where Atlas stands.

## What F-Droid asks for

| It asks | Atlas |
|---|---|
| Developed in public for at least 6 months. Exceptions: the app is proven to have some users, or its maker already keeps other apps on F-Droid | **Not yet.** The repository is public since 2026-12-21, so this is met on 2027-06-21, or earlier with proof of users |
| Free software, built from source, nothing of Google and no trackers | Yes. F-Droid's own scanner looks at every build |
| The same file from both builds, for our own signature | Yes since 2026-12-26, tried by **F-Droid recipe** under Actions. Beta 6 came before that, so hand in a later version |
| Text, icon, pictures and "What's new" in the repository | In [`fastlane/`](../fastlane/metadata/android/en-US) |
| Versions in tags, found by a program | `version.txt` and the tags |
| Real functions beside a web page | Keeps several PCs, checks addresses, saves files to Downloads. A reviewer may ask about this, because the app shows a page from the PC |

## Handing it in

It needs an account on [gitlab.com](https://gitlab.com/users/sign_up), of the person who will answer the reviewers.

1. On GitHub, wait for a version in which **F-Droid recipe** is green with "published" ticked. Put its name, number and full commit in the recipe.
2. [Fork fdroiddata](https://gitlab.com/fdroid/fdroiddata/-/forks/new), as a public project.
3. In the fork, make a branch called `com.atlasaicommand.mobile`, and in it the file `metadata/com.atlasaicommand.mobile.yml`: the recipe without the lines that begin with `#`.
4. Open a merge request with the title `New app: Atlas`. Fill in F-Droid's own form with the text below, and tick only what is true.
5. Answer the reviewers. When GitLab asks for a phone number or a card to run the checks, give nothing, and say so in the merge request: F-Droid starts them itself.

## The text

### Please introduce the functions and usage of your app in summary

Atlas is the phone app for Atlas AI Command, an MIT licensed program that runs AI models on your own PC. You make an invitation on the PC, paste its link in the app, and then ask questions, ask for pictures and save files to the phone. The app connects straight to the PC over Tailscale, a VPN or the home network. It has no server, account, ads or tracking, and it holds no AI model. It needs the PC program, which is in the same repository.

### Please elaborate why you wrote this app

The people an owner invites had to use a browser. The app keeps a list of several PCs, stays signed in, explains why a PC does not answer, and saves files and code straight to Downloads. It opens only private addresses. The page of a PC gets no rights in the app and cannot lead it elsewhere.

### About the 6 months

Say how old the repository is on that day. If it is less than 6 months, say which exception applies, with proof, such as links to people who use the app.

### About the maker

NightCurrent Labs LLC has published another app before, not on F-Droid and not open source. It does not count for the exception, but it can be mentioned.

### Made with AI

Much of the code was written with an AI model, and the commits say so.
