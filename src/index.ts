import express from "express";
import dotenv from "dotenv";
import {pool} from "./db/pool";

dotenv.config();

const app = express();

app.use(express.json());

app.get("/health",(req,res)=>{
    res.status(200).json({
        status: "OK",
        message: "Ledger Engine API is running"
    });
});

app.get("/db-test", async(req,res)=>{
    try{
        const result = await pool.query("SELECT NOW()");

        res.status(200).json({
            status:"Database Connected Successfully",
            time: result.rows[0].now
        });
    }
    catch(error){
        console.error("Database connection failed: ", error);
        res.status(500).json({
            status:"Database connection failed"
        });
    }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, ()=>{
    console.log(`Server running on ${PORT}`)
});