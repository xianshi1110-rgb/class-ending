# 自然观汇报评分（5组独立版）

学生端和教师端均使用五项评分标准，每项2分，总分10分。保留匿名评分、重复提交更新、教师实时均分和清空功能。

## 本地运行

在本目录执行 npm start，访问 http://localhost:3000/ 和 http://localhost:3000/teacher。

## 创建新的公网地址

将本目录单独上传到新的 GitHub 仓库，在 Render 创建新的 Web Service 并连接新仓库。不要替换旧服务，也不要修改旧服务的仓库、分支或启动命令。

- 名称建议：nature-score-5groups（实际域名以 Render 创建结果为准）
- Build Command：npm install
- Start Command：npm start
- Instance Type：Free
- TEACHER_PIN：自行设置教师清空评分使用的 PIN

学生端为新服务根网址，教师端为新服务网址加 /teacher。

新版本没有复制旧评分、学生名单或游戏数据。默认将评分保存到本服务的 scores.json；Render 免费实例重启或重新部署后数据可能丢失。需要长期保存时配置持久化存储并设置 SCORE_DATA_FILE。
