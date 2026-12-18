package app.smarthotspot.pro.data

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "scans")
data class ScanEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val time: Long,
    val score: Int,
    val verdict: String,
    val findings: String,
)

@Entity(tableName = "events")
data class EventEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val time: Long,
    val kind: String,
    val title: String,
    val detail: String,
    val ok: Boolean,
)

@Dao
interface HistoryDao {
    @Insert suspend fun insertScan(s: ScanEntity): Long
    @Insert suspend fun insertEvent(e: EventEntity): Long

    @Query("SELECT * FROM scans ORDER BY time DESC LIMIT 50")
    fun scans(): Flow<List<ScanEntity>>

    @Query("SELECT * FROM events ORDER BY time DESC LIMIT 200")
    fun events(): Flow<List<EventEntity>>

    @Query("DELETE FROM scans") suspend fun clearScans()
    @Query("DELETE FROM events") suspend fun clearEvents()
}

@Database(entities = [ScanEntity::class, EventEntity::class], version = 1, exportSchema = false)
abstract class AppDb : RoomDatabase() {
    abstract fun dao(): HistoryDao

    companion object {
        @Volatile private var inst: AppDb? = null
        fun get(ctx: Context): AppDb = inst ?: synchronized(this) {
            inst ?: Room.databaseBuilder(ctx.applicationContext, AppDb::class.java, "hotspot.db")
                .fallbackToDestructiveMigration()
                .build().also { inst = it }
        }
    }
}
