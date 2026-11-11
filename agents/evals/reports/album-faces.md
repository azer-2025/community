# 相册人物聚类评测报告

- 照片：`lfw_funneled` 里照片最多的 10 个人，每人 20 张，共 200 张（每张只看正中那张脸）
- 模型：insightface buffalo_s（det_500m + w600k_mbf），CPU；规则：人脸置信度 ≥ 0.5，最小 40 像素，最像的 3 张平均相似度 ≥ 0.42 算同一个人

| 真实的人 | 照片 | 没找到脸 | 归进的人物（张数） | 主人物占比 | 主人物里混进别人 |
|---|---|---|---|---|---|
| George_W_Bush | 20 | 0 | #1（20） | 20/20 | 0 |
| Colin_Powell | 20 | 0 | #5（20） | 20/20 | 0 |
| Tony_Blair | 20 | 0 | #8（20） | 20/20 | 0 |
| Donald_Rumsfeld | 20 | 0 | #12（20） | 20/20 | 0 |
| Gerhard_Schroeder | 20 | 0 | #15（20） | 20/20 | 0 |
| Ariel_Sharon | 20 | 0 | #18（20） | 20/20 | 0 |
| Hugo_Chavez | 20 | 0 | #22（20） | 20/20 | 0 |
| Junichiro_Koizumi | 20 | 0 | #25（20） | 20/20 | 0 |
| Jean_Chretien | 20 | 0 | #30（20） | 20/20 | 0 |
| John_Ashcroft | 20 | 0 | #34（20） | 20/20 | 0 |

- 归对：200 / 200 张（归进这个人的主人物、且主人物里没有别人）

- 说明：LFW 是公开的人脸数据集（新闻照片，一人多张），拿来当「一家人的很多张照片」检验聚类；家庭照里老人、小孩、侧脸、背光更多，测试服务器上的演示相册另看效果。数据集不进仓库，复现：下载 LFW（lfw-funneled）后在 backend/ 下运行 `python -m app.services.album eval-faces <lfw_funneled 目录> --out ../agents/evals/reports/album-faces.md`。
