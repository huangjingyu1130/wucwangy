/// 数据库索引性能监控工具
/// 用于监控和优化数据库索引使用情况

use sqlx::{MySqlPool, Row};
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub struct IndexUsage {
    pub table_name: String,
    pub index_name: String,
    pub column_name: String,
    pub cardinality: i64,
    pub is_primary: bool,
    pub is_unique: bool,
    pub usage_count: Option<i64>, // 如果支持的话
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SlowQuery {
    pub sql_text: String,
    pub exec_count: i64,
    pub avg_timer_wait: f64,
    pub max_timer_wait: f64,
    pub sum_rows_examined: i64,
}

pub struct IndexOptimizer {
    pool: MySqlPool,
}

impl IndexOptimizer {
    pub fn new(pool: MySqlPool) -> Self {
        Self { pool }
    }

    /// 检查现有索引的使用情况
    pub async fn check_index_usage(&self) -> Result<Vec<IndexUsage>, sqlx::Error> {
        let query = r#"
            SELECT 
                TABLE_NAME as table_name,
                INDEX_NAME as index_name,
                COLUMN_NAME as column_name,
                CARDINALITY as cardinality,
                CASE WHEN INDEX_NAME = 'PRIMARY' THEN true ELSE false END as is_primary,
                CASE WHEN NON_UNIQUE = 0 THEN true ELSE false END as is_unique
            FROM information_schema.statistics 
            WHERE TABLE_SCHEMA = DATABASE()
            ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX
        "#;

        let rows = sqlx::query(query).fetch_all(&self.pool).await?;
        
        let mut indexes = Vec::new();
        for row in rows {
            indexes.push(IndexUsage {
                table_name: row.get("table_name"),
                index_name: row.get("index_name"),
                column_name: row.get("column_name"),
                cardinality: row.get("cardinality"),
                is_primary: row.get("is_primary"),
                is_unique: row.get("is_unique"),
                usage_count: None, // MySQL默认不跟踪索引使用计数
            });
        }

        Ok(indexes)
    }

    /// 分析慢查询（需要启用性能模式）
    pub async fn analyze_slow_queries(&self) -> Result<Vec<SlowQuery>, sqlx::Error> {
        // 首先检查是否启用了性能模式
        let enabled_check = r#"
            SELECT @@performance_schema as enabled
        "#;

        let row = sqlx::query(enabled_check).fetch_one(&self.pool).await?;
        let enabled: bool = row.get("enabled");

        if !enabled {
            return Err(sqlx::Error::Configuration("Performance schema is not enabled".into()));
        }

        let query = r#"
            SELECT 
                DIGEST_TEXT as sql_text,
                COUNT_STAR as exec_count,
                AVG_TIMER_WAIT/1000000000.0 as avg_timer_wait_seconds,
                MAX_TIMER_WAIT/1000000000.0 as max_timer_wait_seconds,
                SUM_ROWS_EXAMINED as sum_rows_examined
            FROM performance_schema.events_statements_summary_by_digest 
            WHERE AVG_TIMER_WAIT > 1000000000  -- 只看平均执行时间超过1秒的查询
            ORDER BY AVG_TIMER_WAIT DESC 
            LIMIT 20
        "#;

        let rows = sqlx::query(query).fetch_all(&self.pool).await?;
        
        let mut slow_queries = Vec::new();
        for row in rows {
            slow_queries.push(SlowQuery {
                sql_text: row.get("sql_text"),
                exec_count: row.get("exec_count"),
                avg_timer_wait: row.get("avg_timer_wait_seconds"),
                max_timer_wait: row.get("max_timer_wait_seconds"),
                sum_rows_examined: row.get("sum_rows_examined"),
            });
        }

        Ok(slow_queries)
    }

    /// 检查缺失的索引（基于查询模式）
    pub async fn recommend_indexes(&self) -> Result<Vec<String>, sqlx::Error> {
        // 这里是一个简化的示例，实际中应该分析查询日志
        let mut recommendations = Vec::new();

        // 检查常用的查询组合是否有对应的索引
        let common_queries = vec![
            ("inventory", "sku_code, category_id, current_qty"),
            ("inventory", "region_id, received_date"),
            ("outbound", "sku_code, outbound_date"),
            ("purchase_order", "status, created_date"),
        ];

        for (table, columns) in common_queries {
            let existing_index_query = r#"
                SELECT COUNT(*) as count 
                FROM information_schema.statistics 
                WHERE TABLE_SCHEMA = DATABASE() 
                AND TABLE_NAME = ? 
                AND GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) = ?
            "#;

            let row = sqlx::query(existing_index_query)
                .bind(table)
                .bind(columns)
                .fetch_one(&self.pool)
                .await?;

            let count: i64 = row.get("count");
            
            if count == 0 {
                recommendations.push(format!(
                    "建议为表 {}.{} 创建复合索引: CREATE INDEX idx_{}_{} ON {}({})",
                    table, columns, table, columns.replace(", ", "_"), table, columns
                ));
            }
        }

        Ok(recommendations)
    }

    /// 检查重复或冗余的索引
    pub async fn check_redundant_indexes(&self) -> Result<Vec<String>, sqlx::Error> {
        let query = r#"
            SELECT 
                s1.TABLE_NAME,
                s1.INDEX_NAME as idx1,
                s2.INDEX_NAME as idx2,
                GROUP_CONCAT(s1.COLUMN_NAME ORDER BY s1.SEQ_IN_INDEX) as cols1,
                GROUP_CONCAT(s2.COLUMN_NAME ORDER BY s2.SEQ_IN_INDEX) as cols2
            FROM information_schema.statistics s1
            JOIN information_schema.statistics s2 ON (
                s1.TABLE_SCHEMA = s2.TABLE_SCHEMA
                AND s1.TABLE_NAME = s2.TABLE_NAME
                AND s1.INDEX_NAME < s2.INDEX_NAME
            )
            WHERE s1.TABLE_SCHEMA = DATABASE()
            AND s1.NON_UNIQUE = s2.NON_UNIQUE
            AND s1.SEQ_IN_INDEX = 1 AND s2.SEQ_IN_INDEX = 1
            AND s1.COLUMN_NAME = s2.COLUMN_NAME
            GROUP BY s1.TABLE_NAME, s1.INDEX_NAME, s2.INDEX_NAME
            HAVING cols1 LIKE CONCAT(cols2, '%')
            ORDER BY s1.TABLE_NAME, s1.INDEX_NAME
        "#;

        let rows = sqlx::query(query).fetch_all(&self.pool).await?;
        
        let mut redundant = Vec::new();
        for row in rows {
            redundant.push(format!(
                "冗余索引发现: {}.{} 可能是 {}.{} 的子集",
                row.get::<String, _>("TABLE_NAME"),
                row.get::<String, _>("idx1"),
                row.get::<String, _>("TABLE_NAME"),
                row.get::<String, _>("idx2")
            ));
        }

        Ok(redundant)
    }

    /// 更新表统计信息
    pub async fn update_table_statistics(&self) -> Result<(), sqlx::Error> {
        let tables = vec![
            "inventory", "sku_catalog", "purchase_order", 
            "outbound", "category", "regions"
        ];

        for table in tables {
            sqlx::query(&format!("ANALYZE TABLE {}", table))
                .execute(&self.pool)
                .await?;
        }

        Ok(())
    }

    /// 获取表大小信息
    pub async fn get_table_sizes(&self) -> Result<Vec<TableSize>, sqlx::Error> {
        let query = r#"
            SELECT 
                TABLE_NAME as table_name,
                ROUND(((DATA_LENGTH + INDEX_LENGTH) / 1024 / 1024), 2) as size_mb,
                ROUND((DATA_LENGTH / 1024 / 1024), 2) as data_size_mb,
                ROUND((INDEX_LENGTH / 1024 / 1024), 2) as index_size_mb,
                TABLE_ROWS as estimated_rows
            FROM information_schema.TABLES 
            WHERE TABLE_SCHEMA = DATABASE()
            ORDER BY (DATA_LENGTH + INDEX_LENGTH) DESC
        "#;

        let rows = sqlx::query(query).fetch_all(&self.pool).await?;
        
        let mut sizes = Vec::new();
        for row in rows {
            sizes.push(TableSize {
                table_name: row.get("table_name"),
                size_mb: row.get("size_mb"),
                data_size_mb: row.get("data_size_mb"),
                index_size_mb: row.get("index_size_mb"),
                estimated_rows: row.get("estimated_rows"),
            });
        }

        Ok(sizes)
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct TableSize {
    pub table_name: String,
    pub size_mb: f64,
    pub data_size_mb: f64,
    pub index_size_mb: f64,
    pub estimated_rows: i64,
}

/* 
// Usage examples - refer to source code comments
*/