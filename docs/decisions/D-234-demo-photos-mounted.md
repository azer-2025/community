# D-234 演示照片放在服务器仓库目录、只读挂进中台容器，重建容器不丢

- 日期：2026-11-16
- 决定：
  - 演示照片（D-118，AI 生成，不进仓库）在测试服务器上固定放在仓库的 `backend/data/demo-photos/`（`backend/data/` 在 `.gitignore` 里，部署、换分支都不动它），`deploy/compose/app.yml` 用 `./backend/data/demo-photos:/app/backend/data/demo-photos:ro` 只读挂进中台容器。不再用 `docker compose cp` 把照片拷进容器。
  - 挂载后容器里的目录总是在的（没放照片时是个空目录），所以各演示数据判断「有没有演示照片」从「目录在不在」改成「目录里有没有 .jpg」：`backend/app/config.py` 的 `has_demo_photos(folder)`，邻里社区、附近商圈、周边好店帖子、邻里闲置、宠物、家庭安防截图、相册几处演示数据都改用它。
  - `docs/deploy.md`「邻里社区、附近商圈的演示照片」一节改成放目录 + 重建一次容器的做法。
- 理由：照片原来是 `docker compose cp` 拷进容器的，容器一重建（换镜像部署时就会）照片就没了，之后重灌演示数据就灌不出带图的帖子、店铺；服务器上那份源文件还放在 `/tmp`，机器重启也会清掉。已经灌进库里的帖子照片在对象存储里，不受影响，丢的是「以后还能再灌」。
- 没选：照片打进镜像（每次构建多 17MB，而且照片不进仓库，构建机上没有）；命名卷（第一次还是要手工拷进卷，卷里有什么在服务器上看不见、不好换照片）；挂载时用 `create_host_path: false` 让没放照片的环境直接起不来（本地、CI 起 compose 都得先准备照片）。
- 谁同意：B；`deploy/compose/app.yml` 是 A 的部署文件，待 A 确认
- 关联：D-118、D-227；`deploy/compose/app.yml`、`backend/app/config.py`、`backend/app/seed/`（album、community、nearby、pets、security_home、shop、swap）
